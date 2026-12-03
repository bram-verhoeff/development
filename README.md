# SharePoint Oefentool

Een veilige oefenomgeving waarin beginners stap voor stap leren werken met SharePoint.
Alles is nagebootst: er wordt niets echt opgeslagen, geüpload of verstuurd.

## Openen

Open `index.html` in een browser. Er is geen installatie of server nodig.
Na een push zet de workflow in `.github/workflows/deploy-pages.yml` de tool ook online op GitHub Pages.

## Wat zit erin

- **8 begeleide lessen**: rondleiding, openen, map maken, uploaden, zoeken, delen, verplaatsen, verwijderen en terughalen
- **Vrij oefenen** zonder opdrachten
- **💡 Laat zien waar**: laat met een knipperende rand zien waar je moet klikken (dit gebeurt ook vanzelf na 3 verkeerde klikken)
- **🔊 Voorlezen** van de opdrachten (Nederlandse stem van de browser)
- **Tekstgrootte** A / A+ / A++
- **Telefoonversie**: de opdracht staat in een vaste balk onderin, het scherm scrolt vanzelf naar het juiste onderdeel,
  vensters openen midden in beeld, knoppen zijn groter en de tekst zegt "tik" in plaats van "klik"
- Voortgang en instellingen blijven bewaard in de browser (localStorage)

## Bestanden

| Bestand      | Inhoud                                          |
|--------------|-------------------------------------------------|
| `index.html` | Startscherm, uitleg en woordenlijst             |
| `app.js`     | Het nagebootste SharePoint en de lessen (`LESSONS`) |
| `style.css`  | Opmaak                                          |

Een les toevoegen of aanpassen doe je in de lijst `LESSONS` in `app.js`. Elke stap heeft een `text`, een `target`
(waar de aanwijsrand komt) en een `until` (welke actie de stap afrondt), of `next: true` voor een uitlegstap.
