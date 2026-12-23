# oli-designsystem 1.1.0

`oli-designsystem` wird als reguläre npm-Abhängigkeit installiert. Version und Integrität stehen in `package-lock.json`; ein benachbartes Repository oder ein manuell erstelltes Archiv ist nicht erforderlich.

`npm install` und `npm ci` synchronisieren über `postinstall` die installierte Distribution einschließlich Fonts und Lizenzhinweisen nach `public/vendor/oli-designsystem`. Die App lädt diese Assets lokal und funktioniert weiter ohne CDN. Die Desktop-Vorbereitung übernimmt diese synchronisierten Dateien.

Die exakte Version 1.1.0 erneut installieren und synchronisieren

```sh
npm run update:designsystem
```

Der Befehl verwendet `--save-exact` und synchronisiert anschließend die Browser-Assets. Danach `package.json`, `package-lock.json` und die Änderungen in `public/vendor/oli-designsystem` zusammen committen.

Mit `npm run sync:design-system` kannst du die bereits installierten Assets erneut synchronisieren. Der bisherige Befehl `npm run sync:designsystem` bleibt als Alias verfügbar.

Die Sidebar wird einmal neben dem dynamischen `main` initialisiert. Sie startet ausgeklappt und behält die Auswahl auch beim Neuladen in einem schmalen Fenster bei. Beim Verkleinern auf höchstens 35rem wechselt sie zur Symbolansicht, damit die Bedienelemente erreichbar bleiben. `oli-designsystem` übernimmt Animation, Tooltips und den lokalen Zustand unter `pitchary.sidebar.collapsed`. Da der Desktop-Server bei jedem Start einen anderen Port wählt, übernimmt die Webview den letzten Wert beim Start zusätzlich aus einem Cookie mit demselben Namen.
