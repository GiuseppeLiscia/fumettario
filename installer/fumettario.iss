#ifndef AppVersion
  #define AppVersion "0.3.0"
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
Name: "{group}\Reimposta la password"; Filename: "{app}\Fumettario.exe"; Parameters: "--reset-password"; Comment: "Cambia la password di un account di Fumettario"

[Run]
Filename: "{app}\Fumettario.exe"; Description: "Avvia Fumettario"; Flags: nowait postinstall skipifsilent

[UninstallDelete]
; resti eventuali nella cartella del programma (i dati dell'utente stanno altrove)
Type: filesandordirs; Name: "{app}"

[Code]
// Chiude Fumettario (e la sua icona vicino all'orologio) se è in esecuzione
procedure StopFumettario();
var
  ResultCode: Integer;
begin
  Exec(ExpandConstant('{sys}\taskkill.exe'), '/F /IM Fumettario.exe', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
  Sleep(700);
end;

// Prima di installare o aggiornare
function PrepareToInstall(var NeedsRestart: Boolean): String;
begin
  StopFumettario();
  Result := '';
end;

// Prima di disinstallare
function InitializeUninstall(): Boolean;
begin
  StopFumettario();
  Result := True;
end;

// Alla fine della disinstallazione: i dati si cancellano solo se l'utente lo chiede
procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
var
  DataDir: String;
begin
  if CurUninstallStep = usPostUninstall then
  begin
    DataDir := ExpandConstant('{localappdata}\Fumettario');
    if DirExists(DataDir) and (not UninstallSilent()) then
    begin
      if MsgBox('Vuoi eliminare anche i tuoi dati (fumetti, copertine, backup, account e impostazioni)?' + #13#10 + #13#10 +
                DataDir + #13#10 + #13#10 +
                'Se rispondi Si, i dati vengono cancellati e non si possono recuperare. Se rispondi No, restano sul computer.',
                mbConfirmation, MB_YESNO or MB_DEFBUTTON2) = IDYES then
        DelTree(DataDir, True, True, True);
    end;
  end;
end;