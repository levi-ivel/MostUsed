# MostUsed

See which words you use most in your Obsidian vault, a folder, or a single note.

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/images/graph-dark.png">
  <img src="docs/images/mostused.gif" alt="MostUsed opens from the Obsidian ribbon and shows the ten most frequent words in the Travel folder, with a tooltip showing the count for lake.">
</picture>

## Open the graph

Click the document icon in the ribbon or run **MostUsed: Show most used words graph** from the command palette.

The graph starts with your **Top 100** words. Switch to **Top 25** or **Top 10** for a closer look. Hover over a bar to see the exact count.

The graph matches your Obsidian theme and accent color. It updates as you edit notes or change the scan settings.

## Choose what to count

Open **Settings → MostUsed** and choose a **Location**.

- **Entire vault** counts words in all Markdown notes.
- **Folder** includes subfolders. Enter a path from the vault root, such as `Travel/Italy`.
- **Note** counts one file. Both `Travel/Italy/Rome` and `Travel/Italy/Rome.md` work.

Under **Exclusions**, you can skip numbers, common English words, and tags. Enter any other words to skip under **Other words**, one per line. Capitalization doesn't matter.

![MostUsed settings for the Travel folder with numbers, common English words, tags, morning and water excluded](docs/images/settings.png)

## Copy or export the full list

Choose **Show list** in **Settings → MostUsed** to scan again with your current exclusions. The list includes every remaining word, even if the graph shows only the top 10.

Use **Copy list** or **Export .txt** for one entry per line, such as `trail: 74`. **Export .json** saves a JSON object with each word as a key and its count as the value.

![Full word list sorted by count, with copy and export buttons above the results](docs/images/word-list.png)
