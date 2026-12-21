import { Plugin, WorkspaceLeaf, View, TFile, PluginSettingTab, Setting, App, DropdownComponent, debounce, normalizePath, TFolder, Vault } from 'obsidian';
import { Chart, BarController, BarElement, CategoryScale, LinearScale, Tooltip, type ChartOptions } from 'chart.js';
import { addNoteWords, applyExclusions, type WordExclusions } from './word-counting';
import { openGraphExport, showExportMenu, wordListActions } from './graph-export';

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
    private scanId = 0;
    private refreshGraph = debounce(() => this.updateGraph(), 300, true);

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
        if (this.activeView) return;
        const leaf = this.app.workspace.getLeaf();
        const view = new MostUsedWordsView(leaf, this);
        this.activeView = view;
        await leaf.open(view);
        if (leaf.view === view) await leaf.setViewState(leaf.getViewState());
        if (this.activeView === view) await this.updateGraph();
    }

    private async updateGraph() {
        const view = this.activeView;
        if (!view) return;
        const id = ++this.scanId;
        try {
            const words = await this.getSortedWords();
            if (id !== this.scanId || view !== this.activeView) return;
            view.updateContent(words);
        } catch (error) {
            if (id !== this.scanId || view !== this.activeView) return;
            console.error('MostUsed scan failed', error);
            view.clearResults('Could not read notes. Try scanning again.');
        }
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
        if (this.activeView) {
            this.scanId++;
            this.activeView.clearResults('Scanning…');
            this.refreshGraph();
        }
        await this.saveData(this.settings);
    }
}

class MostUsedWordsView extends View {
    private words: [string, number][] = [];
    chart: Chart<'bar'> | null = null;
    private scopeEl!: HTMLElement;
    private exportButton!: HTMLButtonElement;
    private emptyMessage!: HTMLElement;
    private limit = 100;
    plugin: MostUsedWordsPlugin;

    constructor(leaf: WorkspaceLeaf, plugin: MostUsedWordsPlugin) {
        super(leaf);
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

        const controls = header.createDiv('most-used-controls');
        const limit = new DropdownComponent(controls);
        limit.selectEl.setAttribute('aria-label', 'Number of words to show');
        limit.addOptions({ '10': 'Top 10', '25': 'Top 25', '100': 'Top 100' })
            .setValue(String(this.limit))
            .onChange(value => {
                this.limit = Number(value);
                if (this.words.length) this.updateContent(this.words);
            });

        this.exportButton = controls.createEl('button', { text: 'Export' });
        this.emptyMessage = panel.createDiv('most-used-empty');
        const canvas = panel.createDiv('most-used-chart').createEl('canvas');
        this.chart = new Chart(canvas, {
            type: 'bar',
            data: { datasets: [{ label: 'Word count', data: [] }] },
            options: this.chartOptions()
        });
        this.clearResults('Scanning…');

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

    clearResults(message: string) {
        this.words = [];
        if (!this.chart) return;
        this.scopeEl.empty();
        this.exportButton.disabled = true;
        this.exportButton.onclick = null;
        this.chart.canvas.parentElement?.hide();
        this.emptyMessage.setText(message);
        this.emptyMessage.show();
    }

    updateContent(words: [string, number][]) {
        this.words = words;
        if (!this.chart) return;

        const { scanOption, folderPath, notePath } = this.plugin.settings;
        let scope = 'Entire vault';
        if (scanOption === 'folder') scope = folderPath || 'No folder selected';
        if (scanOption === 'note') scope = notePath || 'No note selected';
        this.scopeEl.setText(scope);
        this.emptyMessage.setText('No words found. Check the scan location and exclusions in MostUsed settings.');
        this.emptyMessage.toggle(words.length === 0);
        this.chart.canvas.parentElement?.toggle(words.length > 0);

        const visible = words.slice(0, this.limit);
        const labels = visible.map(([word]) => word);
        const counts = visible.map(([, count]) => count);
        this.chart.data.labels = labels;
        this.chart.data.datasets[0].data = counts;
        this.chart.update('none');

        this.exportButton.disabled = words.length === 0;
        this.exportButton.onclick = () => {
            const location = scanOption === 'vault' ? this.app.vault.getName() : scope;
            showExportMenu(this.exportButton, words, () => {
                openGraphExport(this.app, labels, counts, location, this.chartOptions());
            });
        };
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

        const list = wordListActions(containerEl.ownerDocument, sortedWords);
        const copy = actions.createEl('button', { text: 'Copy list', cls: 'mod-cta' });
        copy.onclick = async () => copy.setText(await list.copy());
        copy.onblur = () => copy.setText('Copy list');

        actions.createEl('button', { text: 'Export .txt' }).onclick = list.downloadText;
        actions.createEl('button', { text: 'Export .json' }).onclick = list.downloadJson;
        containerEl.createDiv({ cls: 'most-used-list', text: list.getText() });
    }
}
