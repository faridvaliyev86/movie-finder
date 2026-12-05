' Launches ml\watch_and_serve.py completely hidden (SW_HIDE = 0, zero console window)
' while still running the firewall-allowed python.exe interpreter.
Set fso = CreateObject("Scripting.FileSystemObject")
Set sh = CreateObject("WScript.Shell")
mlDir = fso.GetParentFolderName(WScript.ScriptFullName)
repoDir = fso.GetParentFolderName(mlDir)
pyExe = "C:\Program Files\Python314\python.exe"
If Not fso.FileExists(pyExe) Then
  pyExe = mlDir & "\.venv\Scripts\pythonw.exe"
End If
scriptPath = mlDir & "\watch_and_serve.py"
sh.CurrentDirectory = repoDir
sh.Run """" & pyExe & """ """ & scriptPath & """", 0, False
