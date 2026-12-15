import UIKit

final class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?
    private weak var mainVC: MainViewController?

    func scene(
        _ scene: UIScene,
        willConnectTo session: UISceneSession,
        options connectionOptions: UIScene.ConnectionOptions
    ) {
        guard let windowScene = scene as? UIWindowScene else { return }
        let win = UIWindow(windowScene: windowScene)
        let root = MainViewController()
        mainVC = root
        win.rootViewController = root
        win.backgroundColor = .black
        win.makeKeyAndVisible()
        self.window = win

        if let urlCtx = connectionOptions.urlContexts.first {
            root.handleIncomingURL(urlCtx.url)
        }
        if let userActivity = connectionOptions.userActivities.first, let url = userActivity.webpageURL {
            root.handleIncomingURL(url)
        }
    }

    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        if let url = URLContexts.first?.url {
            mainVC?.handleIncomingURL(url)
        }
    }

    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        if let url = userActivity.webpageURL {
            mainVC?.handleIncomingURL(url)
        }
    }

    func sceneWillEnterForeground(_ scene: UIScene) {
        mainVC?.onAppForegrounded()
    }
}
