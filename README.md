\# Fumettario



Catalogo personale della collezione di fumetti: serie, albi, copie, creatori e personaggi,

liste, prestiti, statistiche, stampa, importazione ed esportazione. Funziona sul computer di

ognuno, con il proprio database, e dal telefono come app web.



\## Funzioni



\- Catalogo di serie, albi e copie, con copertine, trama, storie, creatori e personaggi

\- Ricerca per codice a barre con la fotocamera e da fonti online

\- Filtri, filtri salvati, cartelle per serie, vista a schede, tabella e copertine

\- Prestiti, lista dei fumetti mancanti e statistiche

\- Stampa con modelli, importazione ed esportazione (XML, testo e archivio `.fumettario`)

\- Più account sullo stesso computer, ognuno con le proprie raccolte e i propri backup

\- Interfaccia in italiano e in inglese, tema chiaro e scuro, traduzione delle trame



\## Installazione su Windows



1\. Scarica `Fumettario-Setup-<versione>.exe` dalla pagina \[Releases](https://github.com/TUO-UTENTE/fumettario/releases).

2\. Eseguilo. Non servono i permessi di amministratore.

&#x20;  Windows può mostrare «Windows ha protetto il PC»: scegli «Ulteriori informazioni → Esegui comunque».

3\. Avvia Fumettario dal menu Start. Si apre il browser e, al primo avvio, crei il tuo account.



I tuoi dati stanno in `%LOCALAPPDATA%\\Fumettario`: aggiornare o disinstallare il programma non li cancella.



\## Sviluppo



Servono Python 3.12 e Node.js 22.



```powershell

\# backend

cd backend

python -m venv .venv

.\\.venv\\Scripts\\python.exe -m pip install -r requirements.txt

.\\.venv\\Scripts\\python.exe -m uvicorn main:app --reload



\# frontend (in un altro terminale)

cd frontend

npm ci

npm run dev

```



Per provare il programma come lo usa l'utente (un solo indirizzo, `http://127.0.0.1:8723`):



```powershell

cd frontend; npm run build; cd ..\\backend

.\\.venv\\Scripts\\python.exe run.py

```



Per costruire l'installatore: `.\\build\_windows.ps1 -Version 0.1.0` (servono Inno Setup 6 e PyInstaller).



\## Dati e servizi esterni



\- Alcuni dati provengono dal \*\*Grand Comics Database™\*\* (\[comics.org](https://www.comics.org)), con licenza

&#x20; \[CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).

\- Le ricerche per codice a barre usano Open Library e Google Books; la traduzione usa un servizio online

&#x20; (MyMemory) e solo quando lo chiedi. Le richieste partono dal tuo computer.

\- I tuoi fumetti restano sul tuo computer: Fumettario non li invia a nessuno.



\## Licenza



Copyright © 2026 Giuseppe Liscia



Questo programma è software libero: puoi ridistribuirlo e modificarlo secondo i termini della

GNU General Public License versione 3, come pubblicata dalla Free Software Foundation.

Il programma è distribuito nella speranza che sia utile, ma \*\*senza alcuna garanzia\*\*.

Vedi il file \[LICENSE](LICENSE).

