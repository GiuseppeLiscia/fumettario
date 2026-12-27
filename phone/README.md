# Fumettario – prova sul telefono (Android)

Piccola app di prova, **non** l'app finale. Serve a verificare, sul telefono vero, i tre punti più incerti prima di costruire
il resto: SQLite nel telefono (plugin Capacitor), accesso a Google Drive dalla WebView, motore di sincronizzazione e tempi.

Il motore sta in `../frontend/src/sync` (lo stesso che hai già provato con Node): questa cartella lo importa da lì.

## Cosa serve
- Node 22 o più recente (ce l'hai già), Android Studio (con SDK e JDK inclusi), un telefono Android con le opzioni sviluppatore
  e il debug USB attivi.
- Sul PC la sincronizzazione con Google Drive già funzionante (`python sync_cloud.py stato` deve dire «collegato: sì»), e il
  computer deve aver sincronizzato almeno una volta con la versione nuova di `sync_engine.py` (pubblica `schema.json`).

## Passi (dalla cartella `phone`)
Il file `package.json` lo gestisce npm: non sovrascriverlo copiando file da altre parti.
```
npm install
npm install react@^19.2.8 react-dom@^19.2.8 @capacitor/core @capacitor/app @capacitor/filesystem @capacitor/android @capacitor-community/sqlite
npm install -D @capacitor/cli vite @vitejs/plugin-react
npx cap add android
npm run android
```
Se `npx cap add android` dice che la cartella `android` esiste già, saltalo.
L'ultimo comando compila, copia i file nel progetto Android e apre Android Studio: da lì premi «Run» con il telefono collegato.
Controlla nel README del plugin `@capacitor-community/sqlite` che la sua versione sia compatibile con la versione di Capacitor
installata (di solito basta prendere entrambe le ultime).

## Sul telefono
1. **Prova SQLite**: crea un database, inserisce mille righe, crea i trigger del motore. Mi servono i tempi e la riga
   «Come sono passate le istruzioni DDL».
2. **Token**: sul PC, `python sync_cloud.py token --copia`. Il token vale circa un'ora e dà accesso alla cartella dell'app su
   Drive: non condividerlo. Invialo al telefono con un messaggio a te stesso, copialo, poi premi «Incolla dagli appunti».
   Se «Incolla dagli appunti» dà «Read permission denied», incolla a mano: tocca a lungo il campo del token e scegli «Incolla».
   Poi «Elenca le librerie nel cloud» e scegli Principale.
3. **Sincronizza**: crea le tabelle dal cloud e scarica i dati. Mi servono: tempo totale, statistiche, conteggi delle tabelle
   (da confrontare con quelli del PC) e «Chiamate al plugin».

Se un passo va in errore il testo completo compare nel riquadro «Risultato»: copialo e mandamelo.

## Cosa NON è verificato (è il motivo della prova)
- Il plugin SQLite: nomi dei metodi, comportamento di `run` e `query` con le transazioni manuali, esecuzione dei trigger.
- Le chiamate a Google Drive dalla WebView (CORS). Se compare un errore di rete o CORS, in `capacitor.config.json` si può
  provare ad aggiungere `"plugins": { "CapacitorHttp": { "enabled": true } }`.
- I tempi: ogni chiamata al plugin attraversa il ponte JavaScript/nativo. Se sono troppo alti, i dati si applicano a gruppi.
