# MostUsed

MostUsed shows a word frequency graph for your Obsidian vault, a folder, or a single note. Spot repeated words in a draft, filter out common words, or export the full list of word counts. All counting happens locally.

[Install MostUsed in Obsidian](https://community.obsidian.md/plugins/most-used) · [Download the latest release](https://github.com/levi-ivel/MostUsed/releases/latest)

This guide covers the development version. Some filters and graph controls are still awaiting release.

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/images/graph-dark.png">
  <img src="docs/images/mostused.gif" alt="MostUsed opens from the Obsidian ribbon and shows the ten most frequent words in the Travel folder, with a tooltip showing the count for lake.">
</picture>

## Install and open the graph

In Obsidian, open **Settings → Community plugins → Browse**, search for **MostUsed**, then select **Install** and **Enable**.

Click the document icon in the ribbon or run **MostUsed: Show most used words graph** from the command palette.

The graph starts with your **Top 100** words. Switch to **Top 25** or **Top 10** for a closer look. Hover over a bar to see the exact count.

The graph matches your Obsidian theme and accent color. It updates as you edit notes or change the scan settings.

## Choose what to count

Open **Settings → MostUsed** and choose a **Location**.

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

## Copy or export the full list

Choose **Show list** in **Settings → MostUsed** to scan again with your current exclusions. The list includes every remaining word, even if the graph shows only the top 10.

Use **Copy list** or **Export .txt** for one entry per line, such as `trail: 74`. **Export .json** saves a JSON object with each word as a key and its count as the value.

![Full word list sorted by count, with copy and export buttons above the results](docs/images/word-list.png)
