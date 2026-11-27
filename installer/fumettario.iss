#ifndef AppVersion
  #define AppVersion "0.1.0"
#endif

[Setup]
AppId={{DF433081-42AF-4A03-B3EC-2A8DEF64A062}
AppName=Fumettario
AppVersion={#AppVersion}
DefaultDirName={autopf}\Fumettario
DefaultGroupName=Fumettario
OutputDir=..\release
OutputBaseFilename=Fumettario-Setup-{#AppVersion}
SetupIconFile=fumettario.ico
UninstallDisplayIcon={app}\Fumettario.exe
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
; si installa solo per l'utente corrente: non serve essere amministratore
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
CloseApplications=yes

[Languages]
Name: "italian"; MessagesFile: "compiler:Languages\Italian.isl"

[Tasks]
Name: "desktopicon"; Description: "Crea un collegamento sul desktop"; GroupDescription: "Collegamenti:"; Flags: unchecked

[Files]
Source: "..\backend\dist\Fumettario\*"; DestDir: "{app}"; Flags: recursesubdirs ignoreversion
Source: "..\LICENSE"; DestDir: "{app}"; Flags: ignoreversion

[Icons]
Name: "{group}\Fumettario"; Filename: "{app}\Fumettario.exe"
Name: "{autodesktop}\Fumettario"; Filename: "{app}\Fumettario.exe"; Tasks: desktopicon

[Run]
Filename: "{app}\Fumettario.exe"; Description: "Avvia Fumettario"; Flags: nowait postinstall skipifsilent