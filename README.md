# <img src="docs/images/icon.svg" width="30" alt=""> MostUsed

MostUsed shows a word frequency graph for your Obsidian vault, a folder, or a single note. Spot repeated words in a draft, save the graph as a PNG, or export the full list of word counts. All counting happens locally.

[Install MostUsed in Obsidian](https://community.obsidian.md/plugins/most-used) · [Download the latest release](https://github.com/levi-ivel/MostUsed/releases/latest)

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/images/graph-dark.png">
  <img src="docs/images/mostused.gif" alt="Opening MostUsed from the Obsidian ribbon, switching the Travel graph to Top 10 and previewing a PNG export.">
</picture>

## Install and open the graph

In Obsidian, open **Settings → Community plugins → Browse**, search for **MostUsed**, then select **Install** and **Enable**.

Click the document icon in the ribbon or run **MostUsed: Show most used words graph** from the command palette. If the graph is already open, either action takes you back to its tab.

The graph starts with your **Top 100** words. Switch to **Top 25** or **Top 10** for a closer look. Hover over a bar or tap it to see the exact count.

The graph matches your Obsidian theme and accent color. It updates as you edit notes or change the scan settings.

On desktop, exports go to your downloads. On mobile, MostUsed saves PNG, TXT and JSON files in the root of your vault and shows the filename. If the name is taken, MostUsed adds a number instead of replacing the file.

<details>
<summary>See MostUsed on Android</summary>

<p>
  <a href="docs/images/android-graph.png"><img src="docs/images/android-graph.png" width="230" alt="Top 10 graph showing 33 uses of lake, with word labels above the navigation bar"></a>
  <a href="docs/images/android-export.png"><img src="docs/images/android-export.png" width="230" alt="PNG preview titled Weekend hikes with the Save PNG to vault button"></a>
  <a href="docs/images/android-list.png"><img src="docs/images/android-list.png" width="230" alt="Full list of 116 words with buttons to copy the counts or save TXT and JSON files"></a>
</p>

</details>

## Save the graph as a PNG

Choose **Export → Export graph as PNG…**. The preview shows the words on the graph in your current theme. Enter a title or keep **Most used words**.

The scan location and “Made with MostUsed” credit are off by default. **Show scan location** adds your vault name, folder path, or note path to the image. Check the preview before sharing, then choose **Download PNG** on desktop or **Save PNG to vault** on mobile.

![PNG preview titled Weekend hikes with the Travel folder and credit visible](docs/images/export-light.png)

## Choose what to count

Select **Settings** next to **Export** on the graph, or open **Settings → MostUsed**. Choose a **Location**.

- **Entire vault** counts words in all Markdown notes.
- **Folder** includes subfolders. Enter a path from the vault root, such as `Travel/Italy`.
- **Note** counts one file. Both `Travel/Italy/Rome` and `Travel/Italy/Rome.md` work.

MostUsed counts `Lake` and `lake` together. For a link like `[[Travel/Italy/Rome|the city]]`, it counts the words in the alias. For a Markdown link, it counts the link text and skips the URL.

## Filter the results

Under **Exclusions**, MostUsed skips **Properties** (YAML at the start of a note) and fenced **Code blocks** by default. Inline code still counts.

For example, to review recent travel notes, choose **Folder** under **Location**, set **Folder path** to `Travel`, and enter `Travel/Archive` under **Folders**.

| Setting | What it skips |
| --- | --- |
| **Folders** | Each folder and its subfolders. Enter one path from the vault root per line. |
| **Common words** | Frequent words in English, Dutch, German, French, or Spanish. Choose one language, or leave it **Off**. |
| **Numbers** | Numbers like `2026`. Words like `B12` still count. |
| **Tags** | Entire tags, including nested tags like `#travel/italy`. |
| **Minimum word length** | Words shorter than the selected length (1–10). Only letters and numbers count toward length. |
| **Other words** | Your own words, one per line. Capitalization doesn't matter. |

<details>
<summary>View the settings for the Travel example</summary>

![MostUsed scanning Travel with Travel/Archive excluded, English common words filtered and minimum word length set to three](docs/images/settings.png)

</details>

## Copy or export the full list

Open **Export** on the graph. The list actions use every word from the same scan, even when the graph shows only the top 10.

- **Copy full list** copies one entry per line, such as `trail: 74`.
- **TXT** saves those lines as a text file.
- **JSON** saves an object with each word as a key and its count as the value.

To scan again and review all counts before exporting, choose **Show list** in **Settings → MostUsed**.

![Full word list sorted by count, with copy and export buttons above the results](docs/images/word-list.png)
