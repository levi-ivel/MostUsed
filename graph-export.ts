import { App, Menu, Modal, Notice, Platform, Setting } from 'obsidian';
import { Chart, type ChartOptions } from 'chart.js';

const defaultTitle = 'Most used words';

// Keep long text inside the image without stretching it
function fitText(ctx: CanvasRenderingContext2D, text: string, width: number) {
    if (ctx.measureText(text).width <= width) return text;
    let prefix = '';
    for (const char of text) {
        if (ctx.measureText(prefix + char + '…').width > width) break;
        prefix += char;
    }
    return prefix + '…';
}

async function saveFile(app: App, doc: Document, filename: string, blob: Blob) {
    if (Platform.isMobile) {
        const dot = filename.lastIndexOf('.');
        let path = filename;
        let number = 1;
        while (app.vault.getAbstractFileByPath(path)) {
            path = `${filename.slice(0, dot)} (${number++})${filename.slice(dot)}`;
        }
        await app.vault.createBinary(path, await blob.arrayBuffer());
        new Notice(`Saved to vault: ${path}`);
        return;
    }

    const url = URL.createObjectURL(blob);
    const link = doc.body.createEl('a', { href: url, attr: { download: filename } });
    try {
        link.click();
    } finally {
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
}

export function wordListActions(app: App, doc: Document, words: [string, number][]) {
    let text: string | undefined;
    const getText = () => text ??= words.map(([word, count]) => `${word}: ${count}`).join('\n');
    const saveList = async (format: 'txt' | 'json') => {
        try {
            const blob = format === 'txt'
                ? new Blob([getText()], { type: 'text/plain' })
                : new Blob([JSON.stringify(Object.fromEntries(words), null, 2)], { type: 'application/json' });
            await saveFile(app, doc, `word-list.${format}`, blob);
        } catch {
            new Notice('Could not save the word list. Try again.');
        }
    };
    return {
        getText,
        async copy() {
            try {
                await navigator.clipboard.writeText(getText());
                return 'Copied';
            } catch {
                return 'Copy failed';
            }
        },
        saveText: () => saveList('txt'),
        saveJson: () => saveList('json')
    };
}

export function showExportMenu(app: App, button: HTMLButtonElement, words: [string, number][], openGraph: () => void) {
    const list = wordListActions(app, button.ownerDocument, words);
    const menu = new Menu();
    menu.addItem(item => item.setTitle('Export graph as PNG…').setIcon('image').onClick(openGraph));
    menu.addSeparator();
    menu.addItem(item => item.setTitle('Copy full list').setIcon('copy').onClick(async () => {
        new Notice(await list.copy());
    }));
    menu.addItem(item => item.setTitle(Platform.isMobile ? 'Save full list to vault (.txt)' : 'Export full list as TXT')
        .setIcon('file-text').onClick(list.saveText));
    menu.addItem(item => item.setTitle(Platform.isMobile ? 'Save full list to vault (.json)' : 'Export full list as JSON')
        .setIcon('file-json').onClick(list.saveJson));
    const { left, bottom } = button.getBoundingClientRect();
    menu.showAtPosition({ x: left, y: bottom }, button.ownerDocument);
}

async function savePng(app: App, canvas: HTMLCanvasElement) {
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'));
    if (!blob) throw new Error('PNG encoding failed');

    await saveFile(app, canvas.ownerDocument, 'most-used-words.png', blob);
}

// Render the selected words at a fixed resolution so the preview and download match
export function openGraphExport(
    app: App, labels: string[], counts: number[], location: string, options: ChartOptions<'bar'>
) {
    const modal = new Modal(app);
    modal.titleEl.setText('Export graph as PNG');
    const { contentEl } = modal;
    const canvas = contentEl.createEl('canvas', { cls: 'most-used-preview' });
    const width = 1080;
    const height = 648;
    const scale = Math.max(1, (labels.length * 18 + 120) / width);
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);

    const padding = { left: 36 * scale, right: 40 * scale, top: 116 * scale, bottom: 40 * scale };
    const style = getComputedStyle(app.workspace.containerEl);
    const color = (name: string) => style.getPropertyValue(name).trim();
    let title = '';
    let showLocation = false;
    let attribution = false;

    function drawHeading({ ctx }: Chart<'bar'>) {
        ctx.save();
        ctx.scale(scale, scale);
        ctx.fillStyle = color('--background-primary');
        ctx.fillRect(0, 0, width, height);
        ctx.fillStyle = color('--text-normal');
        ctx.font = `bold 32px ${style.fontFamily}`;
        ctx.fillText(fitText(ctx, title || defaultTitle, width - 210), 40, showLocation ? 60 : 74);

        ctx.fillStyle = color('--text-muted');
        ctx.font = `18px ${style.fontFamily}`;
        if (showLocation) ctx.fillText(fitText(ctx, location, width - 80), 40, 90);
        ctx.textAlign = 'right';
        ctx.fillText(`Top ${labels.length}`, width - 40, showLocation ? 58 : 72);
        if (attribution) ctx.fillText('Made with MostUsed', width - 40, height - 26);
        ctx.restore();
    }

    const labelSize = labels.length > 50 ? 13 : 16;
    const ticks = options.scales?.x?.ticks;
    if (ticks) {
        ticks.autoSkip = false;
        ticks.maxRotation = 90;
        ticks.font = { size: labelSize, family: style.fontFamily };
    }

    let chart: Chart<'bar'>;
    try {
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('Canvas unavailable');
        ctx.font = `${labelSize}px ${style.fontFamily}`;
        const words = labels.map(word => fitText(ctx, word, 180 * scale));
        chart = new Chart(canvas, {
            type: 'bar',
            data: { labels: words, datasets: [{ data: counts }] },
            options: {
                ...options,
                responsive: false,
                devicePixelRatio: 2,
                events: [],
                font: { ...options.font, size: 16 },
                layout: { padding }
            },
            plugins: [{ id: 'heading', beforeDraw: drawHeading }]
        });
    } catch {
        Chart.getChart(canvas)?.destroy();
        new Notice('Could not create the graph preview.');
        return;
    }
    modal.onClose = () => chart.destroy();

    new Setting(contentEl).setName('Title').addText(input => {
        input.inputEl.maxLength = 120;
        input.setPlaceholder(defaultTitle).onChange(value => {
            title = value.trim();
            chart.draw();
        });
    });
    new Setting(contentEl).setName('Show scan location').setDesc(location)
        .addToggle(toggle => toggle.onChange(value => {
            showLocation = value;
            chart.draw();
        }));
    new Setting(contentEl).setName('Show “Made with MostUsed”')
        .addToggle(toggle => toggle.onChange(value => {
            attribution = value;
            padding.bottom = (value ? 72 : 40) * scale;
            chart.update();
        }));
    new Setting(contentEl).addButton(button => button
        .setButtonText(Platform.isMobile ? 'Save PNG to vault' : 'Download PNG')
        .setCta()
        .onClick(async () => {
            button.setDisabled(true);
            try {
                await savePng(app, canvas);
                modal.close();
            } catch {
                new Notice('Could not export the graph. Try again.');
                button.setDisabled(false);
            }
        }));
    modal.open();
}
