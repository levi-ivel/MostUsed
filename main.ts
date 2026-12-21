import { Plugin, WorkspaceLeaf, View, TFile, PluginSettingTab, Setting, App, DropdownComponent, debounce, normalizePath, Notice, requireApiVersion, TFolder, Vault } from 'obsidian';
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
        const saved: unknown = await this.loadData();
        const overrides = saved && typeof saved === 'object' ? saved : {};
        this.settings = { ...DEFAULT_SETTINGS, ...overrides };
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

        controls.createEl('button', { text: 'Settings' }).onclick = () => this.openSettings();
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

    private async openSettings() {
        const { setting } = this.app as App & {
            setting?: { open(): void | Promise<void>; openTabById(id: string): void | Promise<void> };
        };
        try {
            if (setting) {
                await setting.open();
                await setting.openTabById(this.plugin.manifest.id);
                return;
            }
        } catch (error) {
            console.error('Could not open MostUsed settings', error);
        }
        new Notice('Open Settings and select MostUsed to change the scan location or exclusions.');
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

interface SettingsGroup {
    type: 'group';
    heading: string;
    items: {
        name: string;
        desc?: string;
        visible?: () => boolean;
        render: (setting: Setting) => void;
    }[];
}

class MostUsedWordsSettingTab extends PluginSettingTab {
    plugin: MostUsedWordsPlugin;

    constructor(app: App, plugin: MostUsedWordsPlugin) {
        super(app, plugin);
        this.plugin = plugin;
    }

    getSettingDefinitions(): SettingsGroup[] {
        const { settings } = this.plugin;
        const save = <K extends keyof MostUsedWordsPluginSettings>(key: K, value: MostUsedWordsPluginSettings[K]) => {
            settings[key] = value;
            return this.plugin.saveSettings();
        };
        const toggle = (key: 'excludeProperties' | 'excludeCodeBlocks' | 'excludeNumbers' | 'excludeTags') => {
            return (row: Setting) => {
                row.addToggle(input => input.setValue(settings[key]).onChange(value => save(key, value)));
            };
        };

        return [
            {
                type: 'group',
                heading: 'Notes to scan',
                items: [
                    {
                        name: 'Location',
                        render: row => {
                            row.addDropdown(input => input
                                .addOptions({ vault: 'Entire vault', folder: 'Folder', note: 'Note' })
                                .setValue(settings.scanOption)
                                .onChange(async value => {
                                    if (value !== 'vault' && value !== 'folder' && value !== 'note') return;
                                    settings.scanOption = value;
                                    if (requireApiVersion('1.13.0')) this.refreshDomState();
                                    else this.renderLegacySettings();
                                    await this.plugin.saveSettings();
                                }));
                        }
                    },
                    {
                        name: 'Folder path', desc: 'Includes all subfolders.',
                        visible: () => settings.scanOption === 'folder',
                        render: row => {
                            row.addText(input => input.setPlaceholder('Travel/Italy')
                                .setValue(settings.folderPath).onChange(value => save('folderPath', value)));
                        }
                    },
                    {
                        name: 'Note path', desc: 'The .md extension is optional.',
                        visible: () => settings.scanOption === 'note',
                        render: row => {
                            row.addText(input => input.setPlaceholder('Travel/Italy/Rome')
                                .setValue(settings.notePath).onChange(value => save('notePath', value)));
                        }
                    }
                ]
            },
            {
                type: 'group',
                heading: 'Exclusions',
                items: [
                    {
                        name: 'Folders',
                        desc: 'Skip folders and their subfolders. Enter one path from the vault root per line.',
                        render: row => {
                            row.addTextArea(input => input.setPlaceholder('Templates\nTravel/Archive')
                                .setValue(settings.excludedFolders).onChange(value => save('excludedFolders', value)));
                        }
                    },
                    {
                        name: 'Properties', desc: 'Skip the YAML properties at the start of each note.',
                        render: toggle('excludeProperties')
                    },
                    {
                        name: 'Code blocks', desc: 'Skip fenced code blocks but keep inline code.',
                        render: toggle('excludeCodeBlocks')
                    },
                    { name: 'Numbers', render: toggle('excludeNumbers') },
                    {
                        name: 'Common words', desc: 'Skip common words in the selected language.',
                        render: row => {
                            row.addDropdown(input => input
                                .addOptions({
                                    off: 'Off', english: 'English', dutch: 'Dutch', german: 'German',
                                    french: 'French', spanish: 'Spanish'
                                })
                                .setValue(settings.excludeCommonWords ? settings.commonWordsLanguage : 'off')
                                .onChange(async value => {
                                    settings.excludeCommonWords = value !== 'off';
                                    if (value !== 'off') {
                                        settings.commonWordsLanguage = value as WordExclusions['commonWordsLanguage'];
                                    }
                                    await this.plugin.saveSettings();
                                }));
                        }
                    },
                    { name: 'Tags', desc: 'Skip words that start with #.', render: toggle('excludeTags') },
                    {
                        name: 'Minimum word length', desc: 'Skip shorter words. Only letters and numbers count toward length.',
                        render: row => {
                            row.addSlider(input => input.setLimits(1, 10, 1)
                                .setValue(settings.minimumWordLength).onChange(value => save('minimumWordLength', value)));
                        }
                    },
                    {
                        name: 'Other words', desc: 'Enter one word per line.',
                        render: row => {
                            row.addTextArea(input => input.setValue(settings.customExcludedWords)
                                .onChange(value => save('customExcludedWords', value)));
                        }
                    }
                ]
            },
            {
                type: 'group',
                heading: 'Results',
                items: [
                    {
                        name: 'Full word list', desc: 'Copy all counts or export them as text or JSON.',
                        render: row => {
                            row.addButton(button => button.setButtonText('Show list').setCta()
                                .onClick(() => this.showFullWordList(this.containerEl)));
                        }
                    }
                ]
            }
        ];
    }

    display() {
        this.renderLegacySettings();
    }

    private renderLegacySettings() {
        this.containerEl.empty();
        for (const group of this.getSettingDefinitions()) {
            new Setting(this.containerEl).setName(group.heading).setHeading();
            for (const item of group.items) {
                if (item.visible && !item.visible()) continue;
                const row = new Setting(this.containerEl).setName(item.name);
                if (item.desc) row.setDesc(item.desc);
                item.render(row);
            }
        }
    }

    async showFullWordList(containerEl: HTMLElement) {
        const sortedWords = await this.plugin.getSortedWords();
        containerEl.empty();
        new Setting(containerEl).setName(`Full word list (${sortedWords.length.toLocaleString()})`).setHeading();

        const actions = containerEl.createDiv('most-used-actions');
        actions.createEl('button', { text: 'Back to settings' }).onclick = () => {
            if (requireApiVersion('1.13.0')) this.update();
            else this.renderLegacySettings();
        };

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
