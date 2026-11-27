// Contenuto della guida. Segni nel testo: **grassetto**, {{Tasto}}, [[argomento|testo del link]]
// Blocchi: { h } titolo, { p } paragrafo, { ul } elenco, { ol } passaggi, { note } nota, { keys } tabella dei tasti

export const HELP_GROUPS = [
  {
    id: 'introduzione',
    title: 'Introduzione',
    topics: [
      {
        id: 'benvenuto',
        title: 'Benvenuto in Fumettario',
        blocks: [
          { p: `Fumettario è un catalogo per la tua collezione di fumetti, pensato soprattutto per i fumetti italiani. Registri ogni albo con copertina, creatori, storie, prezzi e stato di lettura, e lo ritrovi in pochi secondi.` },
          { h: `Cosa puoi fare` },
          {
            ul: [
              `Catalogare gli albi che possiedi e quelli che desideri ([[aggiungere]])`,
              `Organizzare la collezione per serie, casa editrice, genere, personaggio e altro ([[cartelle]])`,
              `Cercare e filtrare con condizioni anche complesse ([[filtri]])`,
              `Tenere traccia dei fumetti prestati ([[presta]])`,
              `Importare i dati da Comic Collector ed esportarli ([[importa-esporta]])`,
              `Cambiare tema e disposizione dei pannelli ([[layout-tema]])`,
            ],
          },
          { note: `Premi {{F1}} in qualsiasi momento per aprire questa guida.` },
        ],
      },
      {
        id: 'schermata',
        title: 'La schermata principale',
        blocks: [
          { p: `Sul computer la schermata è divisa in tre pannelli:` },
          {
            ul: [
              `**Cartelle** (a sinistra): raggruppa gli albi secondo il criterio scelto, di solito le serie. Un clic su una voce mostra solo quegli albi.`,
              `**Lista dei fumetti** (al centro): gli albi, come schede, tabella o copertine.`,
              `**Dettagli** (sotto la lista o a destra): tutti i dati dell'albo selezionato.`,
            ],
          },
          { p: `In alto c'è la barra dei menu: **File**, **Modifica**, **Cerca**, **Visualizza**, **Prestiti**, **Strumenti** e **Aiuto**. Il menu Strumenti non è ancora disponibile.` },
          { p: `Sopra la lista trovi il menu **Tutti / Posseduti / Lista desideri** e la casella di ricerca ([[ricerca]]).` },
          { p: `Su uno schermo stretto, come quello di un telefono, l'app mostra una versione semplificata.` },
        ],
      },
    ],
  },
  {
    id: 'fumetti',
    title: 'Gestione Fumetti',
    topics: [
      {
        id: 'aggiungere',
        title: 'Aggiungere un fumetto',
        keywords: 'inserire nuovo albo scheda modulo isbn',
        blocks: [
          { p: `Scegli **Modifica → Aggiungi un fumetto**: si apre una finestra con il modulo, diviso in schede:` },
          {
            ul: [
              `**Principale**: serie, numero, variant, formato, misure, titolo, editore, trama, generi, data di pubblicazione e codice a barre.`,
              `**Personale**: stato (posseduto o lista desideri), proprietario, letto, prezzi con valuta (EUR, ITL, USD), condizione, voto e note.`,
              `**Creatori & Personaggi**: chi ha realizzato l'albo e i personaggi che compaiono.`,
              `**Copertine**: copertina anteriore e posteriore ([[copertine]]).`,
              `**Dettagli**: le storie contenute nell'albo.`,
            ],
          },
          { h: `Dal codice a barre` },
          { p: `Inserendo il codice a barre, Fumettario cerca i dati online: Google Books e Open Library per libri e volumi (ISBN), e un indice locale per le testate da edicola, che suggerisce serie e numero. Con **Aggiorna dai database** (menu del tasto destro) completi i campi vuoti di un albo già inserito.` },
          { p: `Dal telefono, collegandoti in HTTPS, puoi anche inquadrare il codice a barre con la fotocamera.` },
          { note: `Quando indichi una data, l'anno è obbligatorio; mese e giorno sono facoltativi.` },
        ],
      },
      {
        id: 'modificare',
        title: 'Modificare, duplicare e rimuovere',
        keywords: 'elimina cancella canc tasto destro menu contestuale',
        blocks: [
          {
            ul: [
              `**Modifica un fumetto** ({{Ctrl+Invio}}) apre, in una finestra, il modulo con i dati dell'albo selezionato.`,
              `**Duplica un fumetto** crea un nuovo albo indipendente, con creatori, storie e copertine copiati: utile per più copie o per le variant.`,
              `**Rimuovi un fumetto** elimina l'albo selezionato dopo una conferma. Se era in prestito, viene eliminato anche il prestito.`,
            ],
          },
          { p: `Con il **tasto destro** su un albo si apre un menu con gli stessi comandi e altri: aggiornare i dati dai database, cercare o caricare la copertina e cambiare lo stato (posseduto o lista desideri).` },
          { note: `Modifica e duplicazione funzionano su un albo alla volta: con più albi selezionati restano grigie ([[selezione]]).` },
        ],
      },
      {
        id: 'selezione',
        title: 'Selezionare più albi',
        keywords: 'ctrl maiusc shift seleziona tutti multipla',
        blocks: [
          {
            ul: [
              `Un clic seleziona un albo.`,
              `{{Ctrl}} + clic aggiunge o toglie un albo dalla selezione.`,
              `{{Maiusc}} + clic seleziona tutti gli albi tra l'ultimo cliccato e quello attuale.`,
              `**Modifica → Seleziona Tutti** ({{Ctrl+A}}) seleziona tutti gli albi mostrati nella lista.`,
            ],
          },
          { p: `Con più albi selezionati puoi solo eliminarli (dal menu, con il tasto destro o con il pulsante **Elimina selezionati**) o deselezionarli. Modifica, duplicazione e le altre azioni su un singolo albo restano disattivate.` },
        ],
      },
      {
        id: 'copertine',
        title: 'Copertine',
        keywords: 'immagine foto retro trascina',
        blocks: [
          {
            ul: [
              `Nel modulo, scheda **Copertine**, aggiungi la copertina anteriore e posteriore scegliendo un file o trascinandolo.`,
              `Un clic sulla copertina nel pannello Dettagli la apre a tutto schermo.`,
              `Puoi trascinare un'immagine direttamente sul pannello Dettagli per sostituire la copertina.`,
              `Dal menu del tasto destro: **Cerca immagine copertina** apre una ricerca sul web, **Carica copertina da file…** ne salva una dal tuo computer.`,
            ],
          },
          { p: `Le copertine sono salvate insieme al database, in una cartella per ciascuna serie.` },
        ],
      },
      {
        id: 'liste',
        title: 'Gestisci Liste',
        keywords: 'generi persone serie unisci rinomina duplicati editori formati',
        blocks: [
          { p: `**Modifica → Gestisci Liste** serve a tenere in ordine i valori che si ripetono negli albi: generi, persone, serie, case editrici, formati e altro.` },
          {
            ul: [
              `A sinistra scegli la categoria (ad esempio Genere, Casa Editrice, Serie, Proprietario, Storage Box, **Prestato a**).`,
              `Per ogni voce vedi quante volte è usata.`,
            ],
          },
          { h: `Cosa puoi fare` },
          {
            ul: [
              `**Aggiungere** una voce nuova.`,
              `**Rinominare** una voce: il nuovo nome vale in tutti gli albi che la usano.`,
              `**Unire** più voci in una, per correggere i doppioni (ad esempio «Dylan Dog» e «Dylan dog»).`,
              `**Eliminare** le voci selezionate: se sono in uso, la conferma ti avvisa.`,
              `**Selezionare le voci inutilizzate** per eliminarle in una volta sola.`,
            ],
          },
          { note: `Per la categoria **Prestato a**, eliminare una persona elimina anche i suoi prestiti ([[gestione-prestiti]]).` },
        ],
      },
    ],
  },
  {
    id: 'visualizzazione',
    title: 'Personalizzazione Layout',
    topics: [
      {
        id: 'cartelle',
        title: 'Cartelle: raggruppare gli albi',
        keywords: 'albero pannello sinistra criterio nessuno',
        blocks: [
          { p: `Il pannello di sinistra raggruppa gli albi secondo il criterio che scegli da **Visualizza → Cartelle**. Il predefinito è **Serie**.` },
          {
            ul: [
              `**Principale**: Anno di copertina, Casa Editrice, Colore, Formato, Genere, Personaggio, Serie.`,
              `**Prestito**: Prestato a.`,
              `**Personale**: Nella collezione, Proprietario, Storage box.`,
              `**Riconoscimenti**: i ruoli dei creatori (Artista copertina, Colorista copertina, Colorista, Disegnatore, Inchiostratore, Letterista, Soggettista, Sceneggiatore).`,
            ],
          },
          { p: `Un clic su una voce mostra solo quegli albi; **Tutti gli albi** (o **Tutte le serie**) li mostra tutti. Gli albi senza valore finiscono in **[Nessuno]**. Con genere, personaggio e ruoli un albo compare in più cartelle.` },
          { p: `Con **Prestato a** vedi chi ha attualmente dei tuoi fumetti; **[Nessuno]** raccoglie quelli non in prestito.` },
        ],
      },
      {
        id: 'vista',
        title: 'Vista lista',
        keywords: 'tabella colonne schede copertine galleria ordina',
        blocks: [
          { p: `Con **Visualizza → Vista lista** scegli come mostrare gli albi nel pannello centrale:` },
          {
            ul: [
              `**Lista**: tabella con righe e colonne. Il pulsante **Colonne…** (o il tasto destro sull'intestazione) sceglie le colonne visibili; un clic sull'intestazione ordina per quella colonna.`,
              `**Schede**: schede con copertina e dati principali (è la vista predefinita).`,
              `**Copertine**: galleria di sole copertine, mostrate intere.`,
            ],
          },
          { p: `Gli albi in prestito sono segnalati da **In prestito** sulle schede e da un riquadro nel pannello Dettagli; nella tabella c'è la colonna **Prestato a**.` },
        ],
      },
      {
        id: 'layout-tema',
        title: 'Layout schermo e tema',
        keywords: 'chiaro scuro orizzontale verticale nascondi pannello aggiorna f5',
        blocks: [
          { h: `Layout Schermo` },
          {
            ul: [
              `**Layout Orizzontale**: cartelle a sinistra, lista in alto e dettagli sotto.`,
              `**Layout Verticale**: cartelle a sinistra, lista al centro e dettagli a destra.`,
              `**Nascondi Pannello Cartelle**: libera spazio e mostra l'intera collezione.`,
              `**Nascondi Pannello Dettagli**: toglie il pannello di anteprima.`,
            ],
          },
          { h: `Tema` },
          { p: `**Visualizza → Tema** passa da **Chiaro** a **Scuro** subito, per tutta l'applicazione.` },
          { h: `Aggiornare` },
          { p: `**Visualizza → Aggiorna** ({{F5}}) ricarica l'elenco e le cartelle senza ricaricare la pagina.` },
          { note: `Layout, tema, vista e colonne restano memorizzati.` },
        ],
      },
    ],
  },
  {
    id: 'filtri',
    title: 'Filtri e Ricerca',
    topics: [
      {
        id: 'ricerca',
        title: 'Ricerca rapida',
        blocks: [
          { p: `Sopra la lista, la casella di ricerca trova gli albi per nome della serie o per titolo; il menu accanto limita a **Posseduti** o **Lista desideri**.` },
          { p: `Ricerca, cartella scelta e filtro si sommano: vedi solo gli albi che rispettano tutti i criteri.` },
          { p: `Per condizioni più precise usa il [[filtri|filtro]].` },
        ],
      },
      {
        id: 'filtri',
        title: 'Imposta Filtro',
        keywords: 'query condizioni and or not operatori confronto campo',
        blocks: [
          { p: `**Cerca → Imposta Filtro…** apre la finestra in cui costruisci una query.` },
          {
            ol: [
              `Con **A= ＋** aggiungi una condizione.`,
              `Scegli il **Campo** (ad esempio Serie, Titolo, Casa Editrice, Sceneggiatore, [Qualsiasi campo]), il **Confronto** (contiene, uguale, diverso, inizia con, termina con, minore di, maggiore di, è vuoto…) e il **Valore**.`,
              `Con più condizioni, clicca sulla riga **AND / OR** per scegliere se devono valere tutte (AND) o almeno una (OR).`,
              `**A= NOT** inverte la condizione selezionata, **( ) ＋** crea un gruppo annidato e **A= ✕** toglie la riga selezionata.`,
              `Premi **OK**: il filtro si applica alla lista.`,
            ],
          },
          {
            ul: [
              `La casella **Maiuscole/minuscole** rende il confronto sensibile alle maiuscole.`,
              `Una condizione con il valore vuoto non limita nulla.`,
              `In basso un'anteprima mostra la query in forma di testo.`,
              `Le date si scrivono gg/mm/aaaa, mm/aaaa o solo l'anno; i numeri accettano la virgola.`,
            ],
          },
          { p: `**Cerca → Filtro On/Off** accende e spegne il filtro attuale; sopra la lista compare **Filtro attivo ✕** per spegnerlo con un clic.` },
        ],
      },
      {
        id: 'filtri-salvati',
        title: 'Filtri salvati',
        blocks: [
          {
            ul: [
              `**＋** salva le condizioni attuali con un nome.`,
              `**⧉** duplica il filtro selezionato.`,
              `**✎** lo rinomina e, se vuoi, ne aggiorna le condizioni.`,
              `**🗑** lo elimina.`,
              `Un clic su un filtro salvato lo carica nell'editor; poi premi **OK** per applicarlo.`,
            ],
          },
          { p: `I filtri salvati appartengono al database aperto.` },
        ],
      },
    ],
  },
  {
    id: 'prestiti',
    title: 'Gestione Prestiti',
    topics: [
      {
        id: 'presta',
        title: 'Prestare un fumetto',
        keywords: 'prestito prestato a contatti destinatario',
        blocks: [
          {
            ol: [
              `Seleziona un albo della tua collezione.`,
              `Scegli **Prestiti → Presta Fumetto…**.`,
              `In **Prestato a** scegli un nome dall'elenco o scrivine uno nuovo.`,
              `Controlla la **Data prestito** (di default oggi) e aggiungi eventuali **Note prestito**.`,
              `Premi **Conferma**.`,
            ],
          },
          { p: `Da quel momento l'albo ha il segno **In prestito**. Non si possono prestare un albo già in prestito, uno della lista desideri o più albi insieme.` },
          { p: `Le persone si gestiscono da [[liste|Gestisci Liste]], categoria **Prestato a**.` },
        ],
      },
      {
        id: 'restituisci',
        title: 'Restituire un fumetto',
        keywords: 'restituzione rientro',
        blocks: [
          {
            ol: [
              `Seleziona l'albo in prestito.`,
              `Scegli **Prestiti → Restituzione Fumetto…** (è attiva solo per gli albi in prestito).`,
              `Controlla la **Data restituzione** (non può precedere il prestito né essere nel futuro), aggiorna le note e premi **Conferma Restituzione**.`,
            ],
          },
          { p: `Il segno sparisce, l'albo torna disponibile e il prestito resta nello storico.` },
        ],
      },
      {
        id: 'gestione-prestiti',
        title: 'Gestione Prestiti e cronologia',
        keywords: 'storico restituito',
        blocks: [
          { p: `**Prestiti → Gestione Prestiti…** mostra due tabelle:` },
          {
            ul: [
              `**Fumetti prestati**: gli albi attualmente in prestito, con persona, data e note.`,
              `**Cronologia prestiti**: tutti i prestiti conclusi, con data di restituzione e note di restituzione.`,
            ],
          },
          { p: `Seleziona una riga dei fumetti prestati e premi **Restituito** per registrarne il rientro: l'albo passa nella cronologia.` },
        ],
      },
    ],
  },
  {
    id: 'dati',
    title: 'Database e File',
    topics: [
      {
        id: 'database',
        title: 'Database',
        keywords: 'salva apri nuovo elimina fumettario archivio copia di sicurezza backup',
        blocks: [
          { p: `Fumettario può gestire più database, ognuno con i suoi albi e le sue copertine.` },
          {
            ul: [
              `**Nuovo database…** ne crea uno vuoto.`,
              `**Apri database…** ({{Ctrl+O}}) passa a un altro database o ne importa uno da un file **.fumettario**.`,
              `**Salva database** ({{Ctrl+S}}) e **Salva database come…** ({{Ctrl+Maiusc+S}}) producono un file **.fumettario**, un archivio con albi e copertine: è anche la tua copia di sicurezza.`,
              `**Elimina database…** lo sposta nel cestino oppure lo elimina definitivamente.`,
            ],
          },
          { note: `Gli account sono comuni a tutti i database.` },
        ],
      },
      {
        id: 'importa-esporta',
        title: 'Importare ed esportare',
        keywords: 'xml txt comic collector importazione esportazione',
        blocks: [
          {
            ul: [
              `**File → Importa da → File XML (anche Comic Collector)…** legge l'esportazione di Comic Collector: serie, numero, variant, creatori, storie, prezzi e note.`,
              `**File → Importa da → File di testo (TXT)…** importa un elenco in formato testo.`,
              `**File → Esporta come → File XML… / File di testo…** salva tutta la collezione, solo i posseduti o solo la lista desideri.`,
            ],
          },
          { p: `Importando da Comic Collector, gli albi segnati «Non presente nella collezione» possono andare nella lista desideri oppure essere saltati. I prezzi precedenti al 2002 sono letti come lire; i file creati da Fumettario sono riconosciuti e non seguono questa regola.` },
        ],
      },
    ],
  },
  {
    id: 'aiuto',
    title: 'Scorciatoie e domande',
    topics: [
      {
        id: 'scorciatoie',
        title: 'Scorciatoie da tastiera',
        keywords: 'tasti comandi rapidi',
        blocks: [
          {
            keys: [
              [`F1`, `Apre questa guida`],
              [`F5`, `Aggiorna l'elenco e le cartelle (nella collezione)`],
              [`Ctrl+O`, `Apri database`],
              [`Ctrl+S`, `Salva database`],
              [`Ctrl+Maiusc+S`, `Salva database come…`],
              [`Ctrl+Invio`, `Modifica l'albo selezionato`],
              [`Ctrl+A`, `Seleziona tutti gli albi della lista`],
              [`Ctrl + clic`, `Aggiunge o toglie un albo dalla selezione`],
              [`Maiusc + clic`, `Seleziona un intervallo di albi`],
              [`Esc`, `Chiude le finestre e i menu`],
            ],
          },
        ],
      },
      {
        id: 'faq',
        title: 'Domande frequenti',
        keywords: 'problemi domande risposte faq aiuto',
        blocks: [
          { h: `Perché «Modifica un fumetto» è grigio?` },
          { p: `Serve un albo solo selezionato: con nessun albo, o con più albi selezionati, la voce resta disattivata ([[selezione]]).` },
          { h: `Come vedo chi ha i miei fumetti?` },
          { p: `Scegli **Visualizza → Cartelle → Prestito → Prestato a**, oppure apri **Prestiti → Gestione Prestiti…** ([[gestione-prestiti]]).` },
          { h: `La lista è vuota ma so di avere gli albi` },
          { p: `Controlla se è acceso **Filtro attivo**, se la casella di ricerca contiene un testo, il menu Tutti / Posseduti / Lista desideri e la cartella scelta a sinistra: **Tutti gli albi** li mostra tutti.` },
          { h: `Dove sono salvati i miei dati?` },
          { p: `Ogni database è una cartella dentro data/libraries, con i dati e le copertine. Per una copia di sicurezza usa **File → Salva database come…** ([[database]]).` },
          { h: `Come completo i dati di un albo dal codice a barre?` },
          { p: `Con il tasto destro sull'albo scegli **Aggiorna dai database** ([[aggiungere]]).` },
          { h: `I menu Strumenti e Stampa non fanno nulla` },
          { p: `Sono previsti ma non ancora disponibili.` },
        ],
      },
    ],
  },
]