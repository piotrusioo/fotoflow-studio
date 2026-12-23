Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")
appDir = fso.GetParentFolderName(WScript.ScriptFullName)
pythonw = fso.BuildPath(appDir, ".venv\Scripts\pythonw.exe")
startBat = fso.BuildPath(appDir, "start_windows.bat")
shell.CurrentDirectory = appDir

If fso.FileExists(pythonw) Then
    shell.Run Chr(34) & pythonw & Chr(34) & " " & Chr(34) & fso.BuildPath(appDir, "run.py") & Chr(34) & " --desktop", 0, False
Else
    shell.Run "cmd.exe /c " & Chr(34) & startBat & Chr(34), 1, False
End If
