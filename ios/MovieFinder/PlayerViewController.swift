import AVFoundation
import AVKit
import MediaPlayer
import UIKit

final class PlayerViewController: UIViewController, AVPictureInPictureControllerDelegate {
    struct Payload {
        var streamUrl: String
        var fallbackUrl: String
        var title: String
        var referer: String
        var cookie: String
        var resumeSec: Double
        var qualities: [[String: Any]]
        var streams: [[String: Any]]
        var qualityIndex: Int
        var translators: [[String: Any]]
        var translatorId: String
        var subtitles: [[String: Any]]
        var subtitleIndex: Int
        var subtitleOffsetMs: Int
        var hasPrev: Bool
        var hasNext: Bool
        var mediaKey: String
        var imdbId: String
        var isSeries: Bool
        var season: String
        var episode: String
        var autoNext: Bool
        var lang: String
        var posterUrl: String
    }

    struct VttCue {
        let startMs: Int
        let endMs: Int
        let text: String
    }

    var onPlayerAction: ((_ action: String, _ payload: [String: Any]) -> Void)?
    var onDismissed: (() -> Void)?

    private var payload: Payload
    private var player: AVPlayer?
    private var playerLayer: AVPlayerLayer?
    private var pipController: AVPictureInPictureController?
    private var timeObserver: Any?
    private var statusObserver: NSKeyValueObservation?
    private var endObserver: NSObjectProtocol?
    private var didInitialAppear = false
    private var subLoadSeq = 0

    private let videoContainer = UIView()
    private let controlsOverlay = UIView()
    private let topBar = UIView()
    private let bottomBar = UIView()
    private let titleLabel = UILabel()
    private let subtitleLabel = UILabel()
    private let hudLabel = UILabel()
    private let spinner = UIActivityIndicatorView(style: .large)

    private let playPauseBtn = UIButton(type: .system)
    private let elapsedLabel = UILabel()
    private let durationLabel = UILabel()
    private let seekSlider = UISlider()
    private let fitBtn = UIButton(type: .system)
    private let lockBtn = UIButton(type: .system)
    private let rotateBtn = UIButton(type: .system)
    private let pipBtn = UIButton(type: .system)
    private let unlockFloatBtn = UIButton(type: .system)

    private let audioChip = UIButton(type: .system)
    private let subChip = UIButton(type: .system)
    private let subStyleChip = UIButton(type: .system)
    private let qualityChip = UIButton(type: .system)
    private let speedChip = UIButton(type: .system)
    private let prevEpBtn = UIButton(type: .system)
    private let nextEpBtn = UIButton(type: .system)
    private let liveBadgeLabel = UILabel()
    private var seekRowStack: UIStackView?

    private var controlsVisible = false
    private var isSeeking = false
    private var isLocked = false
    private var isZoomFill = false
    private var currentSpeed: Float = 1.0
    private var speedBoostActive = false
    private var triedFallback = false
    private var hideWorkItem: DispatchWorkItem?
    private var hudWorkItem: DispatchWorkItem?
    private var lastReportedSec = -1
    private var cues: [VttCue] = []
    private var isPortraitMode = UIDevice.current.userInterfaceIdiom == .pad
    private var isLiveStream: Bool { payload.mediaKey.hasPrefix("live_") }

    private let isRu: Bool

    init(payload: Payload) {
        self.payload = payload
        self.isRu = payload.lang.lowercased() == "ru"
        super.init(nibName: nil, bundle: nil)
        self.modalPresentationStyle = .fullScreen
    }

    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override var prefersStatusBarHidden: Bool { true }
    override var prefersHomeIndicatorAutoHidden: Bool { !controlsVisible }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .black

        setupViews()
        applySavedSubtitleStyle()
        setupGestures()
        setupRemoteCommands()
        updateChipTitles()
        loadCurrentMedia(resumeSec: payload.resumeSec)
        if payload.subtitleIndex >= 0 && payload.subtitleIndex < payload.subtitles.count {
            loadSubtitle(at: payload.subtitleIndex)
        }
        // Start fullscreen with controls hidden (same as Android / Netflix / YouTube): tap video to show
        setControlsVisible(false)
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        if !didInitialAppear {
            didInitialAppear = true
            if UIDevice.current.userInterfaceIdiom != .pad {
                OrientationLock.mask = .landscape
                requestGeometryUpdate(.landscapeRight)
                isPortraitMode = false
            }
        }
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        playerLayer?.frame = videoContainer.bounds
    }

    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        reportFinalState()
        if isBeingDismissed && UIDevice.current.userInterfaceIdiom != .pad {
            OrientationLock.mask = .portrait
            requestGeometryUpdate(.portrait)
        }
    }

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        if isBeingDismissed {
            let pos = player?.currentTime().seconds ?? 0
            let dur = player?.currentItem?.duration.seconds ?? 0
            cleanupPlayer()
            teardownRemoteCommands()
            onPlayerAction?("closed", [
                "mediaKey": payload.mediaKey,
                "positionSec": pos.isFinite ? pos : 0,
                "durationSec": dur.isFinite ? dur : 0
            ])
            onDismissed?()
        }
    }

    private func tr(_ en: String, _ ru: String) -> String {
        return isRu ? ru : en
    }

    private func requestGeometryUpdate(_ mask: UIInterfaceOrientationMask) {
        if #available(iOS 16.0, *) {
            let scene = view.window?.windowScene
                ?? (UIApplication.shared.connectedScenes.first(where: { $0.activationState == .foregroundActive }) as? UIWindowScene)
                ?? (UIApplication.shared.connectedScenes.first as? UIWindowScene)
            scene?.requestGeometryUpdate(.iOS(interfaceOrientations: mask))
            setNeedsUpdateOfSupportedInterfaceOrientations()
        }
    }

    private func setupViews() {
        videoContainer.frame = view.bounds
        videoContainer.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        videoContainer.backgroundColor = .black
        view.addSubview(videoContainer)

        subtitleLabel.numberOfLines = 4
        subtitleLabel.textAlignment = .center
        subtitleLabel.font = .systemFont(ofSize: UIDevice.current.userInterfaceIdiom == .pad ? 22 : 17, weight: .semibold)
        subtitleLabel.textColor = .white
        subtitleLabel.backgroundColor = UIColor.black.withAlphaComponent(0.6)
        subtitleLabel.layer.cornerRadius = 6
        subtitleLabel.layer.masksToBounds = true
        subtitleLabel.isHidden = true
        subtitleLabel.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(subtitleLabel)

        hudLabel.font = .systemFont(ofSize: 16, weight: .bold)
        hudLabel.textColor = .white
        hudLabel.backgroundColor = UIColor.black.withAlphaComponent(0.75)
        hudLabel.textAlignment = .center
        hudLabel.layer.cornerRadius = 16
        hudLabel.layer.masksToBounds = true
        hudLabel.isHidden = true
        hudLabel.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(hudLabel)

        spinner.color = .white
        spinner.translatesAutoresizingMaskIntoConstraints = false
        spinner.startAnimating()
        view.addSubview(spinner)

        controlsOverlay.frame = view.bounds
        controlsOverlay.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        controlsOverlay.backgroundColor = UIColor.black.withAlphaComponent(0.32)
        controlsOverlay.isHidden = true
        view.addSubview(controlsOverlay)

        topBar.translatesAutoresizingMaskIntoConstraints = false
        controlsOverlay.addSubview(topBar)

        let closeBtn = makeIconButton(systemName: "chevron.backward", action: #selector(onCloseTapped))
        titleLabel.text = payload.title
        titleLabel.font = .systemFont(ofSize: 16, weight: .bold)
        titleLabel.textColor = .white
        titleLabel.lineBreakMode = .byTruncatingTail

        let airplayView = AVRoutePickerView()
        airplayView.tintColor = .white
        airplayView.activeTintColor = UIColor(red: 0.9, green: 0.04, blue: 0.08, alpha: 1.0)
        airplayView.translatesAutoresizingMaskIntoConstraints = false
        airplayView.widthAnchor.constraint(equalToConstant: 36).isActive = true
        airplayView.heightAnchor.constraint(equalToConstant: 36).isActive = true

        pipBtn.setImage(UIImage(systemName: "pip.enter"), for: .normal)
        pipBtn.tintColor = .white
        pipBtn.addTarget(self, action: #selector(onPipTapped), for: .touchUpInside)
        pipBtn.isHidden = !AVPictureInPictureController.isPictureInPictureSupported()

        let topRightStack = UIStackView(arrangedSubviews: [airplayView, pipBtn])
        topRightStack.axis = .horizontal
        topRightStack.spacing = 8
        topRightStack.alignment = .center

        let topStack = UIStackView(arrangedSubviews: [closeBtn, titleLabel, topRightStack])
        topStack.axis = .horizontal
        topStack.spacing = 12
        topStack.alignment = .center
        topStack.translatesAutoresizingMaskIntoConstraints = false
        topBar.addSubview(topStack)

        playPauseBtn.setImage(UIImage(systemName: "pause.fill", withConfiguration: UIImage.SymbolConfiguration(pointSize: 30, weight: .bold)), for: .normal)
        playPauseBtn.tintColor = .white
        playPauseBtn.backgroundColor = UIColor.black.withAlphaComponent(0.55)
        playPauseBtn.layer.cornerRadius = 34
        playPauseBtn.translatesAutoresizingMaskIntoConstraints = false
        playPauseBtn.addTarget(self, action: #selector(onPlayPauseTapped), for: .touchUpInside)
        controlsOverlay.addSubview(playPauseBtn)

        bottomBar.translatesAutoresizingMaskIntoConstraints = false
        controlsOverlay.addSubview(bottomBar)

        elapsedLabel.font = .monospacedDigitSystemFont(ofSize: 12, weight: .medium)
        elapsedLabel.textColor = .white
        elapsedLabel.text = "0:00"
        durationLabel.font = .monospacedDigitSystemFont(ofSize: 12, weight: .medium)
        durationLabel.textColor = .lightGray
        durationLabel.text = "0:00"

        seekSlider.minimumTrackTintColor = UIColor(red: 0.9, green: 0.04, blue: 0.08, alpha: 1.0)
        seekSlider.maximumTrackTintColor = UIColor.white.withAlphaComponent(0.28)
        seekSlider.thumbTintColor = UIColor(red: 0.9, green: 0.04, blue: 0.08, alpha: 1.0)
        seekSlider.addTarget(self, action: #selector(onSeekBegin), for: .touchDown)
        seekSlider.addTarget(self, action: #selector(onSeekChanged), for: .valueChanged)
        seekSlider.addTarget(self, action: #selector(onSeekEnd), for: [.touchUpInside, .touchUpOutside, .touchCancel])

        let seekRow = UIStackView(arrangedSubviews: [elapsedLabel, seekSlider, durationLabel])
        seekRow.axis = .horizontal
        seekRow.spacing = 10
        seekRow.alignment = .center
        seekRow.isHidden = isLiveStream
        self.seekRowStack = seekRow

        liveBadgeLabel.text = "  ● LIVE  "
        liveBadgeLabel.font = .systemFont(ofSize: 12, weight: .bold)
        liveBadgeLabel.textColor = .white
        liveBadgeLabel.backgroundColor = UIColor(red: 0.9, green: 0.04, blue: 0.08, alpha: 1.0)
        liveBadgeLabel.layer.cornerRadius = 11
        liveBadgeLabel.layer.masksToBounds = true
        liveBadgeLabel.isHidden = !isLiveStream
        let liveRow = UIStackView(arrangedSubviews: [liveBadgeLabel, UIView()])
        liveRow.axis = .horizontal
        liveRow.alignment = .center
        liveRow.isHidden = !isLiveStream

        configureChip(prevEpBtn, title: isLiveStream ? tr("‹ Prev Ch", "‹ Пред.") : tr("‹ Prev", "‹ Пред."), action: #selector(onPrevEpisode))
        configureChip(nextEpBtn, title: isLiveStream ? tr("Next Ch ›", "След. ›") : tr("Next ›", "След. ›"), action: #selector(onNextEpisode))
        prevEpBtn.isHidden = !payload.hasPrev
        nextEpBtn.isHidden = !payload.hasNext

        configureChip(audioChip, title: tr("Audio", "Звук"), action: #selector(onAudioTapped))
        configureChip(subChip, title: "CC", action: #selector(onSubTapped))
        configureChip(subStyleChip, title: tr("CC Style", "Стиль CC"), action: #selector(onSubStyleTapped))
        configureChip(qualityChip, title: tr("Quality", "Качество"), action: #selector(onQualityTapped))
        configureChip(speedChip, title: "1x", action: #selector(onSpeedTapped))
        configureChip(fitBtn, title: tr("Fit", "Экран"), action: #selector(onFitTapped))
        configureChip(lockBtn, title: tr("Lock", "Блок."), action: #selector(onLockTapped))
        configureChip(rotateBtn, title: tr("Rotate", "Поворот"), action: #selector(onRotateTapped))
        rotateBtn.isHidden = UIDevice.current.userInterfaceIdiom == .pad

        let chipsRow = UIStackView(arrangedSubviews: [prevEpBtn, nextEpBtn, audioChip, subChip, subStyleChip, qualityChip, speedChip, fitBtn, rotateBtn, lockBtn])
        chipsRow.axis = .horizontal
        chipsRow.spacing = 8
        chipsRow.alignment = .center

        let chipsScroll = UIScrollView()
        chipsScroll.showsHorizontalScrollIndicator = false
        chipsScroll.translatesAutoresizingMaskIntoConstraints = false
        chipsRow.translatesAutoresizingMaskIntoConstraints = false
        chipsScroll.addSubview(chipsRow)

        let bottomStack = UIStackView(arrangedSubviews: [liveRow, seekRow, chipsScroll])
        bottomStack.axis = .vertical
        bottomStack.spacing = 10
        bottomStack.translatesAutoresizingMaskIntoConstraints = false
        bottomBar.addSubview(bottomStack)

        unlockFloatBtn.setImage(UIImage(systemName: "lock.fill"), for: .normal)
        unlockFloatBtn.tintColor = .white
        unlockFloatBtn.backgroundColor = UIColor.black.withAlphaComponent(0.65)
        unlockFloatBtn.layer.cornerRadius = 22
        unlockFloatBtn.translatesAutoresizingMaskIntoConstraints = false
        unlockFloatBtn.isHidden = true
        unlockFloatBtn.addTarget(self, action: #selector(onUnlockTapped), for: .touchUpInside)
        view.addSubview(unlockFloatBtn)

        let safe = view.safeAreaLayoutGuide
        NSLayoutConstraint.activate([
            topBar.topAnchor.constraint(equalTo: safe.topAnchor, constant: 6),
            topBar.leadingAnchor.constraint(equalTo: safe.leadingAnchor, constant: 14),
            topBar.trailingAnchor.constraint(equalTo: safe.trailingAnchor, constant: -14),

            topStack.topAnchor.constraint(equalTo: topBar.topAnchor),
            topStack.bottomAnchor.constraint(equalTo: topBar.bottomAnchor),
            topStack.leadingAnchor.constraint(equalTo: topBar.leadingAnchor),
            topStack.trailingAnchor.constraint(equalTo: topBar.trailingAnchor),

            playPauseBtn.centerXAnchor.constraint(equalTo: controlsOverlay.centerXAnchor),
            playPauseBtn.centerYAnchor.constraint(equalTo: controlsOverlay.centerYAnchor),
            playPauseBtn.widthAnchor.constraint(equalToConstant: 68),
            playPauseBtn.heightAnchor.constraint(equalToConstant: 68),

            bottomBar.bottomAnchor.constraint(equalTo: safe.bottomAnchor, constant: -10),
            bottomBar.leadingAnchor.constraint(equalTo: safe.leadingAnchor, constant: 14),
            bottomBar.trailingAnchor.constraint(equalTo: safe.trailingAnchor, constant: -14),

            bottomStack.topAnchor.constraint(equalTo: bottomBar.topAnchor),
            bottomStack.bottomAnchor.constraint(equalTo: bottomBar.bottomAnchor),
            bottomStack.leadingAnchor.constraint(equalTo: bottomBar.leadingAnchor),
            bottomStack.trailingAnchor.constraint(equalTo: bottomBar.trailingAnchor),

            chipsScroll.heightAnchor.constraint(equalToConstant: 36),
            chipsRow.topAnchor.constraint(equalTo: chipsScroll.topAnchor),
            chipsRow.bottomAnchor.constraint(equalTo: chipsScroll.bottomAnchor),
            chipsRow.leadingAnchor.constraint(equalTo: chipsScroll.leadingAnchor),
            chipsRow.trailingAnchor.constraint(equalTo: chipsScroll.trailingAnchor),
            chipsRow.heightAnchor.constraint(equalTo: chipsScroll.heightAnchor),

            subtitleLabel.centerXAnchor.constraint(equalTo: safe.centerXAnchor),
            subtitleLabel.bottomAnchor.constraint(equalTo: safe.bottomAnchor, constant: -90),
            subtitleLabel.widthAnchor.constraint(lessThanOrEqualTo: safe.widthAnchor, multiplier: 0.86),

            hudLabel.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            hudLabel.topAnchor.constraint(equalTo: safe.topAnchor, constant: 56),
            hudLabel.widthAnchor.constraint(greaterThanOrEqualToConstant: 96),
            hudLabel.heightAnchor.constraint(equalToConstant: 34),

            spinner.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            spinner.centerYAnchor.constraint(equalTo: view.centerYAnchor),

            unlockFloatBtn.topAnchor.constraint(equalTo: safe.topAnchor, constant: 16),
            unlockFloatBtn.trailingAnchor.constraint(equalTo: safe.trailingAnchor, constant: -18),
            unlockFloatBtn.widthAnchor.constraint(equalToConstant: 44),
            unlockFloatBtn.heightAnchor.constraint(equalToConstant: 44)
        ])
    }

    private func makeIconButton(systemName: String, action: Selector) -> UIButton {
        let btn = UIButton(type: .system)
        btn.setImage(UIImage(systemName: systemName, withConfiguration: UIImage.SymbolConfiguration(pointSize: 20, weight: .semibold)), for: .normal)
        btn.tintColor = .white
        btn.addTarget(self, action: action, for: .touchUpInside)
        btn.widthAnchor.constraint(equalToConstant: 38).isActive = true
        btn.heightAnchor.constraint(equalToConstant: 38).isActive = true
        return btn
    }

    private func configureChip(_ btn: UIButton, title: String, action: Selector) {
        var cfg = UIButton.Configuration.filled()
        cfg.baseBackgroundColor = UIColor(white: 0.16, alpha: 0.85)
        cfg.baseForegroundColor = .white
        cfg.contentInsets = NSDirectionalEdgeInsets(top: 6, leading: 12, bottom: 6, trailing: 12)
        cfg.cornerStyle = .capsule
        cfg.title = title
        cfg.titleTextAttributesTransformer = UIConfigurationTextAttributesTransformer { incoming in
            var out = incoming
            out.font = .systemFont(ofSize: 13, weight: .semibold)
            return out
        }
        btn.configuration = cfg
        btn.addTarget(self, action: action, for: .touchUpInside)
    }

    private func updateChipTitles() {
        var qLabel = tr("Auto", "Авто")
        let qCount = payload.streams.count
        if payload.qualityIndex >= 0 && payload.qualityIndex < qCount {
            let st = payload.streams[payload.qualityIndex]
            let name = (st["quality"] as? String) ?? (st["label"] as? String) ?? ""
            if !name.isEmpty { qLabel = name }
        } else if payload.qualityIndex >= 0 && payload.qualityIndex < payload.qualities.count,
                  let name = payload.qualities[payload.qualityIndex]["label"] as? String, !name.isEmpty {
            qLabel = name
        }
        qualityChip.configuration?.title = qLabel
        qualityChip.isHidden = max(qCount, payload.qualities.count) <= 1

        audioChip.isHidden = payload.translators.count <= 1
        speedChip.isHidden = isLiveStream
        speedChip.configuration?.title = currentSpeed == 1.0 ? "1x" : String(format: "%.2gx", currentSpeed)
        subChip.isHidden = isLiveStream
        subStyleChip.isHidden = isLiveStream
        subChip.configuration?.title = payload.subtitleIndex >= 0 ? "CC: On" : "CC: Off"
    }

    func updateTranslators(_ list: [[String: Any]], translatorId: String) {
        if !list.isEmpty { payload.translators = list }
        if !translatorId.isEmpty { payload.translatorId = translatorId }
        updateChipTitles()
    }

    private func applySavedSubtitleStyle() {
        let sp = UserDefaults.standard
        let sizeIdx = sp.object(forKey: "mf_ios_sub_size") as? Int ?? 1
        let isPad = UIDevice.current.userInterfaceIdiom == .pad
        let sizes: [CGFloat] = isPad ? [18, 22, 26, 30] : [14, 17, 21, 25]
        let clamped = max(0, min(sizes.count - 1, sizeIdx))
        let color = sp.string(forKey: "mf_ios_sub_color") ?? "white"
        let bg = sp.string(forKey: "mf_ios_sub_bg") ?? "box"
        subtitleLabel.font = .systemFont(ofSize: sizes[clamped], weight: .semibold)
        subtitleLabel.textColor = color == "yellow" ? UIColor(red: 1.0, green: 0.84, blue: 0.31, alpha: 1.0) : .white
        subtitleLabel.backgroundColor = bg == "none" ? .clear : UIColor.black.withAlphaComponent(0.65)
    }

    @objc private func onSubStyleTapped() {
        let sp = UserDefaults.standard
        let curSize = sp.object(forKey: "mf_ios_sub_size") as? Int ?? 1
        let curColor = sp.string(forKey: "mf_ios_sub_color") ?? "white"
        let curBg = sp.string(forKey: "mf_ios_sub_bg") ?? "box"
        let sizeLabels = ["S", "M", "L", "XL"]
        let alert = UIAlertController(title: tr("Subtitle Style", "Стиль субтитров"), message: nil, preferredStyle: .actionSheet)
        for (i, lbl) in sizeLabels.enumerated() {
            let mark = i == curSize ? "✓ " : ""
            alert.addAction(UIAlertAction(title: mark + tr("Size: \(lbl)", "Размер: \(lbl)"), style: .default) { [weak self] _ in
                sp.set(i, forKey: "mf_ios_sub_size")
                self?.applySavedSubtitleStyle()
            })
        }
        alert.addAction(UIAlertAction(title: (curColor == "white" ? "✓ " : "") + tr("Color: White", "Цвет: Белый"), style: .default) { [weak self] _ in
            sp.set("white", forKey: "mf_ios_sub_color")
            self?.applySavedSubtitleStyle()
        })
        alert.addAction(UIAlertAction(title: (curColor == "yellow" ? "✓ " : "") + tr("Color: Yellow", "Цвет: Жёлтый"), style: .default) { [weak self] _ in
            sp.set("yellow", forKey: "mf_ios_sub_color")
            self?.applySavedSubtitleStyle()
        })
        alert.addAction(UIAlertAction(title: (curBg == "box" ? "✓ " : "") + tr("Background: Box", "Фон: Подложка"), style: .default) { [weak self] _ in
            sp.set("box", forKey: "mf_ios_sub_bg")
            self?.applySavedSubtitleStyle()
        })
        alert.addAction(UIAlertAction(title: (curBg == "none" ? "✓ " : "") + tr("Background: Transparent", "Фон: Прозрачный"), style: .default) { [weak self] _ in
            sp.set("none", forKey: "mf_ios_sub_bg")
            self?.applySavedSubtitleStyle()
        })
        alert.addAction(UIAlertAction(title: tr("Cancel", "Отмена"), style: .cancel))
        presentPopover(alert, from: subStyleChip)
    }

    private func setupGestures() {
        let doubleTap = UITapGestureRecognizer(target: self, action: #selector(onDoubleTap(_:)))
        doubleTap.numberOfTapsRequired = 2
        view.addGestureRecognizer(doubleTap)

        let singleTap = UITapGestureRecognizer(target: self, action: #selector(onSingleTap))
        singleTap.numberOfTapsRequired = 1
        singleTap.require(toFail: doubleTap)
        view.addGestureRecognizer(singleTap)

        let longPress = UILongPressGestureRecognizer(target: self, action: #selector(onLongPress(_:)))
        longPress.minimumPressDuration = 0.35
        view.addGestureRecognizer(longPress)
    }

    @objc private func onSingleTap() {
        if isLocked {
            unlockFloatBtn.isHidden.toggle()
            return
        }
        setControlsVisible(!controlsVisible)
    }

    @objc private func onDoubleTap(_ g: UITapGestureRecognizer) {
        if isLocked || isLiveStream { return }
        let x = g.location(in: view).x
        if x < view.bounds.width * 0.45 {
            seekBy(seconds: -10)
            showHud("-10s")
        } else if x > view.bounds.width * 0.55 {
            seekBy(seconds: 10)
            showHud("+10s")
        } else {
            onPlayPauseTapped()
        }
    }

    @objc private func onLongPress(_ g: UILongPressGestureRecognizer) {
        if isLocked || isLiveStream { return }
        switch g.state {
        case .began:
            speedBoostActive = true
            player?.rate = 2.0
            UIImpactFeedbackGenerator(style: .light).impactOccurred()
            showHud("2x >>")
        case .ended, .cancelled, .failed:
            if speedBoostActive {
                speedBoostActive = false
                if player?.timeControlStatus == .playing {
                    player?.rate = currentSpeed
                }
                hideHud()
            }
        default:
            break
        }
    }

    private func setControlsVisible(_ visible: Bool) {
        controlsVisible = visible
        controlsOverlay.isHidden = !visible
        setNeedsUpdateOfHomeIndicatorAutoHidden()
        if visible { scheduleHideControls() }
    }

    private func scheduleHideControls() {
        hideWorkItem?.cancel()
        guard controlsVisible else { return }
        let item = DispatchWorkItem { [weak self] in
            guard let self, self.controlsVisible, !self.isSeeking, self.presentedViewController == nil else { return }
            self.setControlsVisible(false)
        }
        hideWorkItem = item
        DispatchQueue.main.asyncAfter(deadline: .now() + 4.5, execute: item)
    }

    private func showHud(_ msg: String) {
        hudLabel.text = "  \(msg)  "
        hudLabel.isHidden = false
        hudWorkItem?.cancel()
        let item = DispatchWorkItem { [weak self] in
            if self?.speedBoostActive == false {
                self?.hudLabel.isHidden = true
            }
        }
        hudWorkItem = item
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.0, execute: item)
    }

    private func hideHud() {
        hudWorkItem?.cancel()
        hudLabel.isHidden = true
    }

    private func loadCurrentMedia(resumeSec: Double, isFallback: Bool = false) {
        if !isFallback {
            triedFallback = false
        }
        if !isFallback && payload.streamUrl.lowercased().contains(".mpd") && !payload.fallbackUrl.isEmpty {
            triedFallback = true
            payload.streamUrl = payload.fallbackUrl
        }
        spinner.startAnimating()
        let urlToPlay: String
        if payload.streamUrl.hasPrefix("file://")
            || !payload.referer.isEmpty
            || !payload.cookie.isEmpty
            || payload.streamUrl.contains("#mf_audio")
            || payload.streamUrl.contains("#mf_ua")
            || payload.streamUrl.contains("#mf_ref") {
            urlToPlay = LocalStreamProxy.shared.registerStream(
                url: payload.streamUrl,
                referer: payload.referer,
                cookie: payload.cookie,
                subtitleOffsetMs: payload.subtitleOffsetMs
            )
        } else {
            urlToPlay = LocalStreamProxy.stripUrlFragment(payload.streamUrl)
        }
        guard let url = URL(string: urlToPlay) else { return }

        cleanupPlayer()
        let asset = AVURLAsset(url: url)
        let item = AVPlayerItem(asset: asset)
        let p = AVPlayer(playerItem: item)
        p.allowsExternalPlayback = true
        p.usesExternalPlaybackWhileExternalScreenIsActive = true
        player = p

        let layer = AVPlayerLayer(player: p)
        layer.frame = videoContainer.bounds
        layer.videoGravity = isZoomFill ? .resizeAspectFill : .resizeAspect
        videoContainer.layer.addSublayer(layer)
        playerLayer = layer

        if AVPictureInPictureController.isPictureInPictureSupported() {
            pipController = AVPictureInPictureController(playerLayer: layer)
            pipController?.delegate = self
            pipController?.canStartPictureInPictureAutomaticallyFromInline = true
        }

        statusObserver = item.observe(\.status, options: [.new]) { [weak self] avItem, _ in
            DispatchQueue.main.async {
                guard let self, self.player === p else { return }
                switch avItem.status {
                case .readyToPlay:
                    self.spinner.stopAnimating()
                    if resumeSec > 3 {
                        p.seek(to: CMTime(seconds: resumeSec, preferredTimescale: 600), toleranceBefore: .zero, toleranceAfter: .zero)
                    }
                    p.playImmediately(atRate: self.currentSpeed)
                    self.updatePlayButtonIcon()
                    self.updateNowPlayingInfo()
                case .failed:
                    if !self.triedFallback && !self.payload.fallbackUrl.isEmpty && self.payload.fallbackUrl != self.payload.streamUrl {
                        self.triedFallback = true
                        self.payload.streamUrl = self.payload.fallbackUrl
                        self.loadCurrentMedia(resumeSec: resumeSec, isFallback: true)
                    } else {
                        self.spinner.stopAnimating()
                        self.showHud(self.tr("Stream error", "Ошибка потока"))
                    }
                default:
                    break
                }
            }
        }

        endObserver = NotificationCenter.default.addObserver(forName: .AVPlayerItemDidPlayToEndTime, object: item, queue: .main) { [weak self] _ in
            guard let self else { return }
            self.updatePlayButtonIcon()
            let dur = self.player?.currentItem?.duration.seconds ?? 0
            self.onPlayerAction?("ended", [
                "mediaKey": self.payload.mediaKey,
                "positionSec": 0,
                "durationSec": dur.isFinite ? dur : 0,
                "completed": true
            ])
            if self.payload.autoNext && self.payload.hasNext {
                self.onNextEpisode()
            }
        }

        timeObserver = p.addPeriodicTimeObserver(forInterval: CMTime(seconds: 0.5, preferredTimescale: 600), queue: .main) { [weak self] time in
            self?.onTimeTick(posSec: time.seconds)
        }
    }

    private func cleanupPlayer() {
        if let obs = timeObserver, let p = player {
            p.removeTimeObserver(obs)
        }
        timeObserver = nil
        statusObserver?.invalidate()
        statusObserver = nil
        if let endObserver {
            NotificationCenter.default.removeObserver(endObserver)
        }
        endObserver = nil
        player?.pause()
        playerLayer?.removeFromSuperlayer()
        playerLayer = nil
        pipController = nil
        player = nil
    }

    private func teardownRemoteCommands() {
        let cc = MPRemoteCommandCenter.shared()
        cc.playCommand.removeTarget(nil)
        cc.pauseCommand.removeTarget(nil)
        cc.skipForwardCommand.removeTarget(nil)
        cc.skipBackwardCommand.removeTarget(nil)
        MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
    }

    private func onTimeTick(posSec: Double) {
        guard posSec.isFinite else { return }
        let dur = player?.currentItem?.duration.seconds ?? 0
        if dur.isFinite && dur > 0 {
            if !isSeeking {
                seekSlider.minimumValue = 0
                seekSlider.maximumValue = Float(dur)
                seekSlider.value = Float(posSec)
            }
            elapsedLabel.text = formatTime(Int(posSec))
            durationLabel.text = formatTime(Int(dur))
        }
        updateSubtitleOverlay(posMs: Int(posSec * 1000.0))

        let secInt = Int(posSec)
        if secInt > 5 && abs(secInt - lastReportedSec) >= 5 {
            lastReportedSec = secInt
            persistProgress(posSec: posSec, durSec: dur.isFinite ? dur : 0)
            updateNowPlayingInfo()
        }
    }

    private func persistProgress(posSec: Double, durSec: Double) {
        guard !payload.mediaKey.isEmpty else { return }
        var p = max(0, Int64(posSec))
        let d = max(0, Int64(durSec))
        if d > 60 && p > d - 15 { p = 0 }
        let sp = UserDefaults.standard
        sp.set(p, forKey: "mf_pos_\(payload.mediaKey)")
        sp.set(d, forKey: "mf_dur_\(payload.mediaKey)")
        sp.set(Int64(Date().timeIntervalSince1970 * 1000), forKey: "mf_ts_\(payload.mediaKey)")
        updateMediaKeyIndex(payload.mediaKey)
    }

    private func updateMediaKeyIndex(_ key: String) {
        var keys = UserDefaults.standard.stringArray(forKey: "mf_progress_keys") ?? []
        if !keys.contains(key) {
            keys.append(key)
            UserDefaults.standard.set(keys, forKey: "mf_progress_keys")
        }
    }

    private func reportFinalState() {
        let pos = player?.currentTime().seconds ?? 0
        let dur = player?.currentItem?.duration.seconds ?? 0
        let cleanPos = pos.isFinite ? pos : 0
        let cleanDur = dur.isFinite ? dur : 0
        persistProgress(posSec: cleanPos, durSec: cleanDur)
        onPlayerAction?("returnState", [
            "mediaKey": payload.mediaKey,
            "positionSec": cleanPos,
            "durationSec": cleanDur
        ])
    }

    func applySeamlessSwitch(json: [String: Any]) {
        if let err = json["error"] as? String, !err.isEmpty {
            showHud(err)
            return
        }
        guard let nextUrl = json["streamUrl"] as? String, !nextUrl.isEmpty else { return }
        payload.streamUrl = nextUrl
        payload.fallbackUrl = (json["fallbackUrl"] as? String) ?? ""
        if let r = json["referer"] as? String { payload.referer = r }
        if let t = json["title"] as? String, !t.isEmpty {
            payload.title = t
            titleLabel.text = t
        }
        if let sStr = json["streamsJson"] as? String,
           let sData = sStr.data(using: .utf8),
           let sArr = (try? JSONSerialization.jsonObject(with: sData)) as? [[String: Any]] {
            payload.streams = sArr
            payload.qualities = sArr.map { ["label": ($0["quality"] as? String) ?? ($0["label"] as? String) ?? "Stream"] }
        } else if let qStr = json["qualitiesJson"] as? String,
                  let qData = qStr.data(using: .utf8),
                  let qArr = (try? JSONSerialization.jsonObject(with: qData)) as? [[String: Any]] {
            payload.qualities = qArr
        }
        if let tStr = json["translatorsJson"] as? String,
           let tData = tStr.data(using: .utf8),
           let tArr = (try? JSONSerialization.jsonObject(with: tData)) as? [[String: Any]] {
            payload.translators = tArr
        }
        if let qIdx = json["qualityIndex"] as? Int { payload.qualityIndex = qIdx }
        if let tid = json["translatorId"] as? String { payload.translatorId = tid }
        if let mk = json["mediaKey"] as? String, !mk.isEmpty { payload.mediaKey = mk }
        if let hp = json["hasPrev"] as? Bool { payload.hasPrev = hp }
        if let hn = json["hasNext"] as? Bool { payload.hasNext = hn }
        if let subStr = json["subtitlesJson"] as? String,
           let subData = subStr.data(using: .utf8),
           let subArr = (try? JSONSerialization.jsonObject(with: subData)) as? [[String: Any]] {
            payload.subtitles = subArr
        }
        if let sIdx = json["subtitleIndex"] as? Int {
            payload.subtitleIndex = sIdx
        }
        prevEpBtn.isHidden = !payload.hasPrev
        nextEpBtn.isHidden = !payload.hasNext
        let resumeMs = (json["resumeMs"] as? Double) ?? 0
        updateChipTitles()
        loadCurrentMedia(resumeSec: resumeMs / 1000.0)
        if payload.subtitleIndex >= 0 && payload.subtitleIndex < payload.subtitles.count {
            loadSubtitle(at: payload.subtitleIndex)
        } else {
            cues = []
            subtitleLabel.isHidden = true
        }
    }

    private func loadSubtitle(at index: Int) {
        subLoadSeq += 1
        let mySeq = subLoadSeq
        cues = []
        subtitleLabel.isHidden = true
        guard index >= 0 && index < payload.subtitles.count,
              let rawUrl = payload.subtitles[index]["url"] as? String, !rawUrl.isEmpty else {
            return
        }
        let proxied = rawUrl.hasPrefix("file://")
            ? rawUrl
            : LocalStreamProxy.shared.registerStream(url: rawUrl, referer: payload.referer, cookie: payload.cookie, subtitleAsSrt: true)
        guard let url = URL(string: proxied) else { return }
        URLSession.shared.dataTask(with: url) { [weak self] data, _, _ in
            guard let data, let text = String(data: data, encoding: .utf8) else { return }
            let parsed = Self.parseVttCues(LocalStreamProxy.convertSrtToVtt(text))
            DispatchQueue.main.async {
                guard let self, self.subLoadSeq == mySeq else { return }
                self.cues = parsed
            }
        }.resume()
    }

    private func updateSubtitleOverlay(posMs: Int) {
        guard !cues.isEmpty else {
            subtitleLabel.isHidden = true
            return
        }
        let shifted = posMs - payload.subtitleOffsetMs
        if let cue = cues.first(where: { shifted >= $0.startMs && shifted <= $0.endMs }) {
            subtitleLabel.text = " \(cue.text) "
            subtitleLabel.isHidden = false
        } else {
            subtitleLabel.isHidden = true
        }
    }

    private static func parseVttCues(_ vtt: String) -> [VttCue] {
        var out: [VttCue] = []
        let lines = vtt.replacingOccurrences(of: "\r\n", with: "\n").components(separatedBy: "\n")
        var i = 0
        while i < lines.count {
            let line = lines[i].trimmingCharacters(in: .whitespaces)
            if line.contains("-->") {
                let parts = line.components(separatedBy: "-->")
                if parts.count == 2,
                   let sMs = parseVttTime(parts[0]),
                   let eMs = parseVttTime(parts[1].trimmingCharacters(in: .whitespaces).components(separatedBy: " ").first ?? parts[1]) {
                    i += 1
                    var textLines: [String] = []
                    while i < lines.count && !lines[i].trimmingCharacters(in: .whitespaces).isEmpty {
                        let cleaned = lines[i].replacingOccurrences(of: "<[^>]+>", with: "", options: .regularExpression)
                        textLines.append(cleaned)
                        i += 1
                    }
                    let full = textLines.joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines)
                    if !full.isEmpty {
                        out.append(VttCue(startMs: sMs, endMs: eMs, text: full))
                    }
                }
            }
            i += 1
        }
        return out
    }

    private static func parseVttTime(_ s: String) -> Int? {
        let clean = s.trimmingCharacters(in: .whitespaces).replacingOccurrences(of: ",", with: ".")
        let parts = clean.split(separator: ":")
        guard parts.count == 2 || parts.count == 3 else { return nil }
        let h = parts.count == 3 ? (Int(parts[0]) ?? 0) : 0
        let m = Int(parts[parts.count - 2]) ?? 0
        let secParts = parts[parts.count - 1].split(separator: ".")
        let sec = Int(secParts[0]) ?? 0
        let ms = secParts.count > 1 ? (Int(secParts[1].prefix(3).padding(toLength: 3, withPad: "0", startingAt: 0)) ?? 0) : 0
        return ((h * 3600) + (m * 60) + sec) * 1000 + ms
    }

    @objc private func onCloseTapped() {
        dismiss(animated: true)
    }

    @objc private func onPipTapped() {
        pipController?.startPictureInPicture()
    }

    @objc private func onPlayPauseTapped() {
        guard let player else { return }
        if player.timeControlStatus == .playing {
            player.pause()
        } else {
            if let cur = player.currentItem, cur.currentTime() >= cur.duration {
                player.seek(to: .zero)
            }
            player.playImmediately(atRate: currentSpeed)
        }
        updatePlayButtonIcon()
        scheduleHideControls()
    }

    private func updatePlayButtonIcon() {
        let playing = player?.timeControlStatus == .playing
        let name = playing ? "pause.fill" : "play.fill"
        playPauseBtn.setImage(UIImage(systemName: name, withConfiguration: UIImage.SymbolConfiguration(pointSize: 30, weight: .bold)), for: .normal)
    }

    private func seekBy(seconds: Double) {
        guard let player else { return }
        let cur = player.currentTime().seconds
        let dur = player.currentItem?.duration.seconds ?? 0
        var target = max(0, (cur.isFinite ? cur : 0) + seconds)
        if dur.isFinite && dur > 0 { target = min(dur, target) }
        player.seek(to: CMTime(seconds: target, preferredTimescale: 600), toleranceBefore: .zero, toleranceAfter: .zero)
        scheduleHideControls()
    }

    @objc private func onSeekBegin() { isSeeking = true; hideWorkItem?.cancel() }
    @objc private func onSeekChanged() {
        elapsedLabel.text = formatTime(Int(seekSlider.value))
    }
    @objc private func onSeekEnd() {
        isSeeking = false
        player?.seek(to: CMTime(seconds: Double(seekSlider.value), preferredTimescale: 600), toleranceBefore: .zero, toleranceAfter: .zero)
        scheduleHideControls()
    }

    @objc private func onFitTapped() {
        isZoomFill.toggle()
        playerLayer?.videoGravity = isZoomFill ? .resizeAspectFill : .resizeAspect
        fitBtn.configuration?.title = isZoomFill ? tr("Fill", "Заполн.") : tr("Fit", "Экран")
        showHud(isZoomFill ? tr("Fill", "На весь экран") : tr("Fit", "По размеру"))
    }

    @objc private func onLockTapped() {
        isLocked = true
        setControlsVisible(false)
        unlockFloatBtn.isHidden = false
    }

    @objc private func onUnlockTapped() {
        isLocked = false
        unlockFloatBtn.isHidden = true
        setControlsVisible(true)
    }

    @objc private func onRotateTapped() {
        isPortraitMode.toggle()
        let nextMask: UIInterfaceOrientationMask = isPortraitMode ? .portrait : .landscape
        OrientationLock.mask = nextMask
        requestGeometryUpdate(nextMask)
        scheduleHideControls()
    }

    @objc private func onPrevEpisode() {
        onPlayerAction?("prevEpisode", ["mediaKey": payload.mediaKey])
    }

    @objc private func onNextEpisode() {
        onPlayerAction?("nextEpisode", ["mediaKey": payload.mediaKey])
    }

    @objc private func onAudioTapped() {
        let alert = UIAlertController(title: tr("Audio", "Озвучка"), message: nil, preferredStyle: .actionSheet)
        for trObj in payload.translators {
            let tid = String(describing: trObj["id"] ?? "")
            let label = (trObj["label"] as? String) ?? (trObj["name"] as? String) ?? "Audio"
            let mark = tid == payload.translatorId ? "✓ " : ""
            alert.addAction(UIAlertAction(title: mark + label, style: .default) { [weak self] _ in
                guard let self else { return }
                self.payload.translatorId = tid
                let pos = self.player?.currentTime().seconds ?? 0
                self.onPlayerAction?("switchAudio", ["translatorId": tid, "positionSec": pos.isFinite ? pos : 0])
            })
        }
        alert.addAction(UIAlertAction(title: tr("Cancel", "Отмена"), style: .cancel))
        presentPopover(alert, from: audioChip)
    }

    @objc private func onQualityTapped() {
        let alert = UIAlertController(title: tr("Quality", "Качество"), message: nil, preferredStyle: .actionSheet)
        let list = !payload.streams.isEmpty ? payload.streams : payload.qualities
        for (idx, q) in list.enumerated() {
            let label = (q["quality"] as? String) ?? (q["label"] as? String) ?? "Stream"
            let mark = idx == payload.qualityIndex ? "✓ " : ""
            alert.addAction(UIAlertAction(title: mark + label, style: .default) { [weak self] _ in
                guard let self else { return }
                let pos = self.player?.currentTime().seconds ?? 0
                self.payload.qualityIndex = idx
                if idx < self.payload.streams.count {
                    let st = self.payload.streams[idx]
                    if let nextUrl = st["url"] as? String, !nextUrl.isEmpty {
                        self.payload.streamUrl = nextUrl
                        self.payload.fallbackUrl = (st["mp4Url"] as? String) ?? ""
                        self.updateChipTitles()
                        self.loadCurrentMedia(resumeSec: pos.isFinite ? pos : 0)
                        return
                    }
                }
                self.onPlayerAction?("switchQuality", ["index": idx, "positionSec": pos.isFinite ? pos : 0])
            })
        }
        alert.addAction(UIAlertAction(title: tr("Cancel", "Отмена"), style: .cancel))
        presentPopover(alert, from: qualityChip)
    }

    @objc private func onSubTapped() {
        let alert = UIAlertController(title: tr("Subtitles", "Субтитры"), message: nil, preferredStyle: .actionSheet)
        alert.addAction(UIAlertAction(title: (payload.subtitleIndex < 0 ? "✓ " : "") + tr("Off", "Выкл."), style: .default) { [weak self] _ in
            guard let self else { return }
            self.payload.subtitleIndex = -1
            self.cues = []
            self.subtitleLabel.isHidden = true
            self.updateChipTitles()
            self.onPlayerAction?("subtitleState", ["subtitleIndex": -1, "subtitleOffsetMs": self.payload.subtitleOffsetMs])
        })
        for (idx, sub) in payload.subtitles.enumerated() {
            let label = (sub["label"] as? String) ?? "Subtitles"
            let mark = idx == payload.subtitleIndex ? "✓ " : ""
            alert.addAction(UIAlertAction(title: mark + label, style: .default) { [weak self] _ in
                guard let self else { return }
                self.payload.subtitleIndex = idx
                self.loadSubtitle(at: idx)
                self.updateChipTitles()
                self.onPlayerAction?("subtitleState", ["subtitleIndex": idx, "subtitleOffsetMs": self.payload.subtitleOffsetMs])
            })
        }
        alert.addAction(UIAlertAction(title: tr("Timing (-0.5s)", "Раньше (-0.5с)"), style: .default) { [weak self] _ in
            guard let self else { return }
            self.payload.subtitleOffsetMs -= 500
            self.onPlayerAction?("subtitleState", ["subtitleIndex": self.payload.subtitleIndex, "subtitleOffsetMs": self.payload.subtitleOffsetMs])
            self.showHud(String(format: "CC %+.1fs", Double(self.payload.subtitleOffsetMs) / 1000.0))
        })
        alert.addAction(UIAlertAction(title: tr("Timing (+0.5s)", "Позже (+0.5с)"), style: .default) { [weak self] _ in
            guard let self else { return }
            self.payload.subtitleOffsetMs += 500
            self.onPlayerAction?("subtitleState", ["subtitleIndex": self.payload.subtitleIndex, "subtitleOffsetMs": self.payload.subtitleOffsetMs])
            self.showHud(String(format: "CC %+.1fs", Double(self.payload.subtitleOffsetMs) / 1000.0))
        })
        alert.addAction(UIAlertAction(title: tr("Cancel", "Отмена"), style: .cancel))
        presentPopover(alert, from: subChip)
    }

    @objc private func onSpeedTapped() {
        let speeds: [Float] = [0.75, 1.0, 1.25, 1.5, 2.0]
        let alert = UIAlertController(title: tr("Speed", "Скорость"), message: nil, preferredStyle: .actionSheet)
        for s in speeds {
            let lbl = s == 1.0 ? "1x" : String(format: "%.2gx", s)
            let mark = s == currentSpeed ? "✓ " : ""
            alert.addAction(UIAlertAction(title: mark + lbl, style: .default) { [weak self] _ in
                self?.currentSpeed = s
                if self?.player?.timeControlStatus == .playing {
                    self?.player?.rate = s
                }
                self?.updateChipTitles()
            })
        }
        alert.addAction(UIAlertAction(title: tr("Cancel", "Отмена"), style: .cancel))
        presentPopover(alert, from: speedChip)
    }

    private func presentPopover(_ alert: UIAlertController, from sourceView: UIView) {
        if let pop = alert.popoverPresentationController {
            pop.sourceView = sourceView
            pop.sourceRect = sourceView.bounds
        }
        present(alert, animated: true)
    }

    private func setupRemoteCommands() {
        let cc = MPRemoteCommandCenter.shared()
        cc.playCommand.addTarget { [weak self] _ in
            self?.player?.playImmediately(atRate: self?.currentSpeed ?? 1.0)
            self?.updatePlayButtonIcon()
            return .success
        }
        cc.pauseCommand.addTarget { [weak self] _ in
            self?.player?.pause()
            self?.updatePlayButtonIcon()
            return .success
        }
        cc.skipForwardCommand.preferredIntervals = [10]
        cc.skipForwardCommand.addTarget { [weak self] _ in
            self?.seekBy(seconds: 10)
            return .success
        }
        cc.skipBackwardCommand.preferredIntervals = [10]
        cc.skipBackwardCommand.addTarget { [weak self] _ in
            self?.seekBy(seconds: -10)
            return .success
        }
    }

    private func updateNowPlayingInfo() {
        var info: [String: Any] = [
            MPMediaItemPropertyTitle: payload.title,
            MPNowPlayingInfoPropertyPlaybackRate: player?.rate ?? 0
        ]
        if let dur = player?.currentItem?.duration.seconds, dur.isFinite {
            info[MPMediaItemPropertyPlaybackDuration] = dur
        }
        if let pos = player?.currentTime().seconds, pos.isFinite {
            info[MPNowPlayingInfoPropertyElapsedPlaybackTime] = pos
        }
        MPNowPlayingInfoCenter.default().nowPlayingInfo = info
    }

    private func formatTime(_ totalSec: Int) -> String {
        let s = max(0, totalSec)
        let h = s / 3600
        let m = (s % 3600) / 60
        let sec = s % 60
        if h > 0 {
            return String(format: "%d:%02d:%02d", h, m, sec)
        }
        return String(format: "%d:%02d", m, sec)
    }

    func pictureInPictureController(_ pictureInPictureController: AVPictureInPictureController, restoreUserInterfaceForPictureInPictureStopWithCompletionHandler completionHandler: @escaping (Bool) -> Void) {
        completionHandler(true)
    }
}
