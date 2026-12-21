import { Plugin, WorkspaceLeaf, View, TFile, PluginSettingTab, Setting, App, DropdownComponent, debounce, TFolder, Vault } from 'obsidian';
import { Chart, BarController, BarElement, CategoryScale, LinearScale, Tooltip, type ChartOptions } from 'chart.js';

Chart.register(BarController, BarElement, CategoryScale, LinearScale, Tooltip);

interface MostUsedWordsPluginSettings {
    excludeNumbers: boolean;
    excludeCommonWords: boolean;
    excludeTags: boolean;
    customExcludedWords: string;
    scanOption: 'vault' | 'folder' | 'note';
    folderPath: string;
    notePath: string;
}

const DEFAULT_SETTINGS: MostUsedWordsPluginSettings = {
    excludeNumbers: false,
    excludeCommonWords: false,
    excludeTags: false,
    customExcludedWords: '',
    scanOption: 'vault',
    folderPath: '',
    notePath: '',
};

export default class MostUsedWordsPlugin extends Plugin {
    public activeView: MostUsedWordsView | null = null;
    public settings!: MostUsedWordsPluginSettings;
    private refreshGraph = debounce(async () => {
        const view = this.activeView;
        if (!view) return;
        const { labels, data } = await this.getGraphData();
        if (view === this.activeView) {
            view.updateContent(labels, data);
            view.setTabText();
        }
    }, 300, true);

    async onload() {
        await this.loadSettings();

        const showGraph = () => this.showMostUsedWordsGraph();
        this.addRibbonIcon('document', 'Show most used words graph', showGraph);

        this.addCommand({
            id: 'show-most-used-words-graph',
            name: 'Show most used words graph',
            callback: showGraph
        });

        this.addSettingTab(new MostUsedWordsSettingTab(this.app, this));

        const refresh = () => {
            if (this.activeView) this.refreshGraph();
        };
        this.registerEvent(this.app.vault.on('modify', refresh));
        this.registerEvent(this.app.vault.on('create', refresh));
        this.registerEvent(this.app.vault.on('delete', refresh));
        this.registerEvent(this.app.vault.on('rename', refresh));

        this.registerEvent(this.app.workspace.on('quit', () => {
            this.closeMostUsedWordsGraph();
        }));
    }

    async showMostUsedWordsGraph() {
        if (!this.activeView) {
            const { labels, data } = await this.getGraphData();
            const leaf = this.app.workspace.getLeaf();
            const view = new MostUsedWordsView(leaf, labels, data, this);
            leaf.open(view);
            this.activeView = view;
        }
    }

    private async getGraphData() {
        const topWords = (await this.getSortedWords()).slice(0, 100);
        return {
            labels: topWords.map(([word]) => word),
            data: topWords.map(([_, count]) => count)
        };
    }

    async calculateWordCountMap() {
        const currentWordCountMap = new Map<string, number>();

        const vault = this.app.vault;
        let notes: TFile[] = [];

        if (this.settings.scanOption === 'vault') {
            notes = vault.getMarkdownFiles();
        } else if (this.settings.scanOption === 'folder') {
            const folder = vault.getAbstractFileByPath(this.settings.folderPath);
            if (folder instanceof TFolder) {
                Vault.recurseChildren(folder, file => {
                    if (file instanceof TFile && file.extension === 'md') notes.push(file);
                });
                // Obsidian visits siblings in reverse order. Keep the original order for tied counts.
                notes.reverse();
            }
        } else if (this.settings.scanOption === 'note') {
            let notePath = this.settings.notePath.trim();
            if (!notePath.endsWith('.md')) {
                notePath += '.md';
            }
            const note = vault.getAbstractFileByPath(notePath);
            if (note instanceof TFile) {
                notes = [note];
            }
        }

        for (const note of notes) {
            const content = await vault.cachedRead(note);
            const normalized = content.toLowerCase().replace(/[^a-z0-9#\s]+/g, '');
            for (const word of normalized.match(/\S+/g) ?? []) {
                currentWordCountMap.set(word, (currentWordCountMap.get(word) ?? 0) + 1);
            }
        }

        this.applySettingsFilters(currentWordCountMap);

        return currentWordCountMap;
    }

    applySettingsFilters(wordCountMap: Map<string, number>) {
        if (this.settings.excludeNumbers) {
            wordCountMap.forEach((count, word) => {
                if (!isNaN(Number(word))) {
                    wordCountMap.delete(word);
                }
            });
        }

        if (this.settings.excludeCommonWords) {
            for (const word of ['the', 'be', 'to', 'of', 'and', 'a', 'in', 'that', 'have', 'i', 'me', 'they', 'is', 'it']) {
                wordCountMap.delete(word);
            }
        }

        if (this.settings.excludeTags) {
            wordCountMap.forEach((count, word) => {
                if (word.startsWith('#')) {
                    wordCountMap.delete(word);
                }
            });
        }

        for (const word of this.settings.customExcludedWords.split('\n')) {
            wordCountMap.delete(word.trim().toLowerCase());
        }
    }

    async getSortedWords() {
        const words = await this.calculateWordCountMap();
        return Array.from(words).sort((a, b) => b[1] - a[1]);
    }

    closeMostUsedWordsGraph() {
        this.activeView?.unload();
    }

    onunload() {
        this.refreshGraph.cancel();
        this.closeMostUsedWordsGraph();
    }

    async loadSettings() {
        this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
    }

    async saveSettings() {
        await this.saveData(this.settings);
        if (this.activeView) this.refreshGraph();
    }
}

class MostUsedWordsView extends View {
    labels: string[];
    data: number[];
    chart: Chart<'bar'> | null = null;
    private scopeEl!: HTMLElement;
    private emptyMessage!: HTMLElement;
    private limit = 100;
    plugin: MostUsedWordsPlugin;

    constructor(leaf: WorkspaceLeaf, labels: string[], data: number[], plugin: MostUsedWordsPlugin) {
        super(leaf);
        this.labels = labels;
        this.data = data;
        this.plugin = plugin;
    }

    getViewType() {
        return 'most-used-words-view';
    }

    getDisplayText() {
        return 'Most used words graph';
    }

    onload() {
        const panel = this.containerEl.createDiv('most-used-graph');
        const header = panel.createDiv('most-used-header');
        const heading = header.createDiv();
        heading.createEl('h2', { text: 'Most used words' });
        this.scopeEl = heading.createDiv('most-used-scope');

        const limit = new DropdownComponent(header);
        limit.selectEl.setAttribute('aria-label', 'Number of words to show');
        limit.addOptions({ '10': 'Top 10', '25': 'Top 25', '100': 'Top 100' })
            .setValue(String(this.limit))
            .onChange(value => {
                this.limit = Number(value);
                this.updateContent(this.labels, this.data);
            });

        this.emptyMessage = panel.createDiv({
            cls: 'most-used-empty',
            text: 'No words found. Check the scan location and exclusions in MostUsed settings.'
        });
        const canvas = panel.createDiv('most-used-chart').createEl('canvas');
        this.chart = new Chart(canvas, {
            type: 'bar',
            data: { datasets: [{ label: 'Word count', data: [] }] },
            options: this.chartOptions()
        });
        this.updateContent(this.labels, this.data);

        this.registerEvent(this.app.workspace.on('css-change', () => {
            if (!this.chart) return;
            this.chart.options = this.chartOptions();
            this.chart.update();
        }));
    }

    updateContent(labels: string[], data: number[]) {
        this.labels = labels;
        this.data = data;
        if (!this.chart) return;

        const { scanOption, folderPath, notePath } = this.plugin.settings;
        let scope = 'Entire vault';
        if (scanOption === 'folder') scope = folderPath || 'No folder selected';
        if (scanOption === 'note') scope = notePath || 'No note selected';
        this.scopeEl.setText(scope);
        this.emptyMessage.toggle(labels.length === 0);
        this.chart.canvas.parentElement?.toggle(labels.length > 0);
        this.chart.data.labels = labels.slice(0, this.limit);
        this.chart.data.datasets[0].data = data.slice(0, this.limit);
        this.chart.update('none');
    }

    private chartOptions(): ChartOptions<'bar'> {
        const style = getComputedStyle(this.containerEl);
        const color = (name: string) => style.getPropertyValue(name).trim();
        const text = color('--text-normal');
        const border = color('--background-modifier-border');
        return {
            maintainAspectRatio: false,
            animation: false,
            font: { family: style.fontFamily },
            interaction: { mode: 'index', intersect: false },
            datasets: {
                bar: {
                    backgroundColor: color('--interactive-accent'),
                    hoverBackgroundColor: color('--interactive-accent-hover'),
                    borderRadius: 4,
                    maxBarThickness: 64
                }
            },
            scales: {
                x: {
                    grid: { display: false },
                    border: { color: border },
                    ticks: { color: text, autoSkipPadding: 8 }
                },
                y: {
                    beginAtZero: true,
                    border: { display: false },
                    grid: { color: border },
                    ticks: { color: color('--text-muted'), precision: 0 }
                }
            },
            plugins: {
                tooltip: {
                    backgroundColor: color('--background-secondary'),
                    borderColor: border,
                    borderWidth: 1,
                    titleColor: text,
                    bodyColor: text,
                    displayColors: false,
                    padding: 10
                }
            }
        };
    }

    setTabText() {
        const leaf = this.leaf;
        if (leaf) {
            const title = 'Most used words';
            leaf.setEphemeralState({
                ...leaf.getEphemeralState(),
                title: title
            });
        }
    }

    unload() {
        if (this.chart) {
            this.chart.destroy();
            this.chart = null;
        }
        super.unload();
        if (this.plugin) {
            this.plugin.activeView = null;
        }
    }
}

class MostUsedWordsSettingTab extends PluginSettingTab {
    plugin: MostUsedWordsPlugin;

    constructor(app: App, plugin: MostUsedWordsPlugin) {
        super(app, plugin);
        this.plugin = plugin;
    }

    display() {
        const { containerEl } = this;

        containerEl.empty();
        containerEl.createEl('h2', { text: 'Most Used Words Plugin Settings' });

        new Setting(containerEl)
            .setName('Exclude Numbers')
            .setDesc('Exclude numbers from the word count')
            .addToggle(toggle => toggle
                .setValue(this.plugin.settings.excludeNumbers)
                .onChange(async (value: boolean) => {
                    this.plugin.settings.excludeNumbers = value;
                    await this.plugin.saveSettings();
                }));

        new Setting(containerEl)
            .setName('Exclude Common Words')
            .setDesc('Exclude common English words from the word count')
            .addToggle(toggle => toggle
                .setValue(this.plugin.settings.excludeCommonWords)
                .onChange(async (value: boolean) => {
                    this.plugin.settings.excludeCommonWords = value;
                    await this.plugin.saveSettings();
                }));

        new Setting(containerEl)
            .setName('Exclude Tags')
            .setDesc('Exclude words that are tags (starting with #)')
            .addToggle(toggle => toggle
                .setValue(this.plugin.settings.excludeTags)
                .onChange(async (value: boolean) => {
                    this.plugin.settings.excludeTags = value;
                    await this.plugin.saveSettings();
                }));

        new Setting(containerEl)
            .setName('Custom Excluded Words')
            .setDesc('Enter words to exclude from the word count, one per line')
            .addTextArea(textArea => textArea
                .setValue(this.plugin.settings.customExcludedWords)
                .onChange(async (value: string) => {
                    this.plugin.settings.customExcludedWords = value;
                    await this.plugin.saveSettings();
                }));

        new Setting(containerEl)
            .setName('Scan Option')
            .setDesc('Choose what to scan for the most used words')
            .addDropdown(dropdown => dropdown
                .addOptions({
                    'vault': 'Scan entire vault',
                    'folder': 'Scan specific folder',
                    'note': 'Scan specific note'
                })
                .setValue(this.plugin.settings.scanOption)
                .onChange(async (value: string) => {
                    this.plugin.settings.scanOption = value as MostUsedWordsPluginSettings['scanOption'];
                    await this.plugin.saveSettings();
                }));

        new Setting(containerEl)
            .setName('Folder Name')
            .setDesc('Enter the name of the folder (use / if nested in another folder E.g: bigfoldername/smallfoldername)')
            .addText(text => text
                .setValue(this.plugin.settings.folderPath)
                .onChange(async (value: string) => {
                    this.plugin.settings.folderPath = value;
                    await this.plugin.saveSettings();
                }));

        new Setting(containerEl)
            .setName('Note Name')
            .setDesc('Enter the name of the note (use / if nested in a folder E.g: foldername/notename)')
            .addText(text => text
                .setValue(this.plugin.settings.notePath)
                .onChange(async (value: string) => {
                    this.plugin.settings.notePath = value;
                    await this.plugin.saveSettings();
                }));

        new Setting(containerEl)
            .setName('View Full Word List')
            .setDesc('View and export the complete word list with their frequencies')
            .addButton(button => button
                .setButtonText('Show List')
                .onClick(() => this.showFullWordList(containerEl)));
    }

    async showFullWordList(containerEl: HTMLElement) {
        const sortedWords = await this.plugin.getSortedWords();
        containerEl.empty();
        containerEl.createEl('h2', { text: 'Complete Word List' });

        const wordListContainer = containerEl.createEl('div', { cls: 'word-list-container' });

        const text = sortedWords.map(([word, count]) => `${word}: ${count}`).join('\n');
        wordListContainer.style.whiteSpace = 'pre-wrap';
        wordListContainer.textContent = text;

        const buttonContainer = containerEl.createEl('div', { cls: 'button-container' });

        buttonContainer.createEl('button', { text: 'Copy to Clipboard' }).addEventListener('click', () => {
            navigator.clipboard.writeText(text);
        });

        buttonContainer.createEl('button', { text: 'Export as .txt' }).addEventListener('click', () => {
            this.downloadWordList('word-list.txt', new Blob([text], { type: 'text/plain' }));
        });

        buttonContainer.createEl('button', { text: 'Export as .json' }).addEventListener('click', () => {
            const json = JSON.stringify(Object.fromEntries(sortedWords), null, 2);
            this.downloadWordList('word-list.json', new Blob([json], { type: 'application/json' }));
        });

        buttonContainer.createEl('button', { text: 'Back to Settings' }).addEventListener('click', () => {
            this.display();
        });
    }

    private downloadWordList(filename: string, blob: Blob) {
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = filename;
        link.click();
        URL.revokeObjectURL(url);
    }
}
