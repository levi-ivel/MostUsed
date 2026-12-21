import { Plugin, WorkspaceLeaf, View, TFile, PluginSettingTab, Setting, App, DropdownComponent, debounce, normalizePath, TFolder, Vault } from 'obsidian';
import { Chart, BarController, BarElement, CategoryScale, LinearScale, Tooltip, type ChartOptions } from 'chart.js';
import { addNoteWords, applyExclusions, type WordExclusions } from './word-counting';

Chart.register(BarController, BarElement, CategoryScale, LinearScale, Tooltip);

interface MostUsedWordsPluginSettings extends WordExclusions {
    scanOption: 'vault' | 'folder' | 'note';
    folderPath: string;
    notePath: string;
    excludedFolders: string;
}

const DEFAULT_SETTINGS: MostUsedWordsPluginSettings = {
    excludeProperties: true,
    excludeCodeBlocks: true,
    excludeNumbers: false,
    excludeCommonWords: false,
    commonWordsLanguage: 'english',
    excludeTags: false,
    minimumWordLength: 1,
    customExcludedWords: '',
    scanOption: 'vault',
    folderPath: '',
    notePath: '',
    excludedFolders: '',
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
            this.activeView = view;
            await leaf.open(view);
            if (leaf.view === view) await leaf.setViewState(leaf.getViewState());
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

        const settings = { ...this.settings };
        const excludedFolders = settings.excludedFolders.split('\n')
            .map(path => normalizePath(path.trim()))
            .filter(path => path && path !== '/')
            .map(path => `${path}/`);

        for (const note of notes) {
            if (excludedFolders.some(folder => note.path.startsWith(folder))) continue;
            const content = await vault.cachedRead(note);
            addNoteWords(currentWordCountMap, content, settings);
        }

        applyExclusions(currentWordCountMap, settings);
        return currentWordCountMap;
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

        const refreshTheme = () => {
            if (!this.chart) return;
            this.chart.options = this.chartOptions();
            this.chart.update();
        };
        this.registerEvent(this.app.workspace.on('css-change', refreshTheme));

        const accentObserver = new MutationObserver(refreshTheme);
        accentObserver.observe(this.containerEl.ownerDocument.body, { attributeFilter: ['style'] });
        this.register(() => accentObserver.disconnect());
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
        containerEl.createEl('h2', { text: 'Notes to scan' });
        new Setting(containerEl)
            .setName('Location')
            .addDropdown(dropdown => dropdown
                .addOptions({
                    'vault': 'Entire vault',
                    'folder': 'Folder',
                    'note': 'Note'
                })
                .setValue(this.plugin.settings.scanOption)
                .onChange(async (value: string) => {
                    this.plugin.settings.scanOption = value as MostUsedWordsPluginSettings['scanOption'];
                    updatePaths();
                    await this.plugin.saveSettings();
                }));

        const folder = new Setting(containerEl)
            .setName('Folder path')
            .setDesc('Includes all subfolders.')
            .addText(text => text
                .setPlaceholder('Travel/Italy')
                .setValue(this.plugin.settings.folderPath)
                .onChange(async (value: string) => {
                    this.plugin.settings.folderPath = value;
                    await this.plugin.saveSettings();
                }));

        const note = new Setting(containerEl)
            .setName('Note path')
            .setDesc('The .md extension is optional.')
            .addText(text => text
                .setPlaceholder('Travel/Italy/Rome')
                .setValue(this.plugin.settings.notePath)
                .onChange(async (value: string) => {
                    this.plugin.settings.notePath = value;
                    await this.plugin.saveSettings();
                }));

        const updatePaths = () => {
            folder.settingEl.toggle(this.plugin.settings.scanOption === 'folder');
            note.settingEl.toggle(this.plugin.settings.scanOption === 'note');
        };
        updatePaths();

        containerEl.createEl('h2', { text: 'Exclusions' });
        new Setting(containerEl)
            .setName('Folders')
            .setDesc('Skip folders and their subfolders. Enter one path from the vault root per line.')
            .addTextArea(textArea => textArea
                .setPlaceholder('Templates\nTravel/Archive')
                .setValue(this.plugin.settings.excludedFolders)
                .onChange(async value => {
                    this.plugin.settings.excludedFolders = value;
                    await this.plugin.saveSettings();
                }));

        new Setting(containerEl)
            .setName('Properties')
            .setDesc('Skip the YAML properties at the start of each note.')
            .addToggle(toggle => toggle
                .setValue(this.plugin.settings.excludeProperties)
                .onChange(async value => {
                    this.plugin.settings.excludeProperties = value;
                    await this.plugin.saveSettings();
                }));

        new Setting(containerEl)
            .setName('Code blocks')
            .setDesc('Skip fenced code blocks but keep inline code.')
            .addToggle(toggle => toggle
                .setValue(this.plugin.settings.excludeCodeBlocks)
                .onChange(async value => {
                    this.plugin.settings.excludeCodeBlocks = value;
                    await this.plugin.saveSettings();
                }));

        new Setting(containerEl)
            .setName('Numbers')
            .addToggle(toggle => toggle
                .setValue(this.plugin.settings.excludeNumbers)
                .onChange(async (value: boolean) => {
                    this.plugin.settings.excludeNumbers = value;
                    await this.plugin.saveSettings();
                }));

        new Setting(containerEl)
            .setName('Common words')
            .setDesc('Skip common words in the selected language.')
            .addDropdown(dropdown => dropdown
                .addOptions({
                    off: 'Off',
                    english: 'English',
                    dutch: 'Dutch',
                    german: 'German',
                    french: 'French',
                    spanish: 'Spanish'
                })
                .setValue(this.plugin.settings.excludeCommonWords ? this.plugin.settings.commonWordsLanguage : 'off')
                .onChange(async value => {
                    this.plugin.settings.excludeCommonWords = value !== 'off';
                    if (value !== 'off') {
                        this.plugin.settings.commonWordsLanguage = value as WordExclusions['commonWordsLanguage'];
                    }
                    await this.plugin.saveSettings();
                }));

        new Setting(containerEl)
            .setName('Tags')
            .setDesc('Skip words that start with #.')
            .addToggle(toggle => toggle
                .setValue(this.plugin.settings.excludeTags)
                .onChange(async (value: boolean) => {
                    this.plugin.settings.excludeTags = value;
                    await this.plugin.saveSettings();
                }));

        new Setting(containerEl)
            .setName('Minimum word length')
            .setDesc('Skip shorter words. Only letters and numbers count toward length.')
            .addSlider(slider => slider
                .setLimits(1, 10, 1)
                .setValue(this.plugin.settings.minimumWordLength)
                .onChange(async value => {
                    this.plugin.settings.minimumWordLength = value;
                    await this.plugin.saveSettings();
                }));

        new Setting(containerEl)
            .setName('Other words')
            .setDesc('Enter one word per line.')
            .addTextArea(textArea => textArea
                .setValue(this.plugin.settings.customExcludedWords)
                .onChange(async (value: string) => {
                    this.plugin.settings.customExcludedWords = value;
                    await this.plugin.saveSettings();
                }));

        containerEl.createEl('h2', { text: 'Results' });
        new Setting(containerEl)
            .setName('Full word list')
            .setDesc('Copy all counts or export them as text or JSON.')
            .addButton(button => button
                .setButtonText('Show list')
                .setCta()
                .onClick(() => this.showFullWordList(containerEl)));
    }

    async showFullWordList(containerEl: HTMLElement) {
        const sortedWords = await this.plugin.getSortedWords();
        containerEl.empty();
        containerEl.createEl('h2', { text: `Full word list (${sortedWords.length.toLocaleString()})` });

        const actions = containerEl.createDiv('most-used-actions');
        actions.createEl('button', { text: 'Back to settings' }).onclick = () => this.display();

        if (!sortedWords.length) {
            containerEl.createDiv({ text: 'No words found. Check the scan location and exclusions.' });
            return;
        }

        const text = sortedWords.map(([word, count]) => `${word}: ${count}`).join('\n');
        const copy = actions.createEl('button', { text: 'Copy list', cls: 'mod-cta' });
        copy.onclick = async () => {
            try {
                await navigator.clipboard.writeText(text);
                copy.setText('Copied');
            } catch {
                copy.setText('Copy failed');
            }
        };
        copy.onblur = () => copy.setText('Copy list');

        actions.createEl('button', { text: 'Export .txt' }).onclick = () => {
            this.downloadWordList('word-list.txt', new Blob([text], { type: 'text/plain' }));
        };

        actions.createEl('button', { text: 'Export .json' }).onclick = () => {
            const json = JSON.stringify(Object.fromEntries(sortedWords), null, 2);
            this.downloadWordList('word-list.json', new Blob([json], { type: 'application/json' }));
        };

        containerEl.createDiv({ cls: 'most-used-list', text });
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
