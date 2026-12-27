; Flydigi Open Station — Windows Native GUI Setup Wizard (Inno Setup)
#ifndef AppVersion
  #define AppVersion "0.1.1"
#endif

[Setup]
AppId={{8D6B4F6C-3A14-4C93-9B61-5E8A7F2D9C41}
AppName=Flydigi Open Station
AppVersion={#AppVersion}
AppPublisher=Flydigi Open Station
AppPublisherURL=https://openflydigi.pages.dev
AppSupportURL=https://github.com/ve3dy/flydigi-open-station/issues
AppUpdatesURL=https://github.com/ve3dy/flydigi-open-station/releases
DefaultDirName={localappdata}\FlydigiOpenStation
DefaultGroupName=Flydigi Open Station
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
PrivilegesRequiredOverridesAllowed=dialog
OutputDir=..\..\dist
OutputBaseFilename=Flydigi-Open-Station-Setup-x64
Compression=lzma2/ultra64
SolidCompression=yes
WizardStyle=modern
CloseApplications=yes
RestartApplications=no
UninstallDisplayName=Flydigi Open Station
UninstallDisplayIcon={app}\flydigi-companion.exe
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "autostart"; Description: "Start Flydigi companion automatically when Windows starts (recommended)"; GroupDescription: "Background companion:"
Name: "desktopicon"; Description: "Create a desktop shortcut"; GroupDescription: "Additional shortcuts:"; Flags: unchecked

[Files]
Source: "..\..\target\release\flydigi.exe"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\..\target\release\flydigi-companion.exe"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\..\LICENSE"; DestDir: "{app}"; Flags: ignoreversion

[Icons]
Name: "{autoprograms}\Flydigi Open Station"; Filename: "{app}\flydigi-companion.exe"; Comment: "Launch Flydigi Open Station companion and open web studio"
Name: "{autodesktop}\Flydigi Open Station"; Filename: "{app}\flydigi-companion.exe"; Tasks: desktopicon

[Registry]
Root: HKCU; Subkey: "Software\Microsoft\Windows\CurrentVersion\Run"; ValueType: string; ValueName: "FlydigiOpenStation"; ValueData: """{app}\flydigi-companion.exe"" --no-open"; Flags: uninsdeletevalue; Tasks: autostart

[Run]
Filename: "{app}\flydigi-companion.exe"; Parameters: "--no-open"; Description: "Start Flydigi companion in the background now"; Flags: nowait postinstall skipifsilent

[UninstallRun]
Filename: "{sys}\taskkill.exe"; Parameters: "/F /IM flydigi-companion.exe"; Flags: runhidden; RunOnceId: "KillCompanion"
Filename: "{sys}\taskkill.exe"; Parameters: "/F /IM flydigi.exe"; Flags: runhidden; RunOnceId: "KillDaemon"
