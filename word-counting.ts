export interface WordExclusions {
    excludeProperties: boolean;
    excludeNumbers: boolean;
    excludeCommonWords: boolean;
    excludeTags: boolean;
    customExcludedWords: string;
}

const properties = /^\uFEFF?---[ \t]*\r?\n(?:[^\n]*\n)*?---[ \t]*(?:\r?\n|$)/;
const commonWords = ['the', 'be', 'to', 'of', 'and', 'a', 'in', 'that', 'have', 'i', 'me', 'they', 'is', 'it'];

// Match nested tags before ordinary words so that excluding a tag removes all of it
const tag = /#[\p{L}\p{N}_][\p{L}\p{M}\p{N}_/-]*/u;
const word = /[\p{L}\p{N}][\p{L}\p{M}\p{N}]*(?:'[\p{L}\p{N}][\p{L}\p{M}\p{N}]*)*/u;
const tokens = new RegExp(`${tag.source}|${word.source}`, 'gu');

// Keep the alias or the note title and headings, without treating headings as tags
function wikiLinkText(_match: string, target: string, alias?: string) {
    if (alias) return ` ${alias} `;
    const [path, ...headings] = target.split('#');
    const title = path.slice(path.lastIndexOf('/') + 1).replace(/\.md$/i, '');
    return ` ${title} ${headings.join(' ')} `;
}

// Match words instead of deleting punctuation so adjacent words never merge
function wordsIn(text: string) {
    const normalized = text
        .replace(/\[\[([^\[\]|\r\n]+)(?:\|([^\[\]\r\n]*))?\]\]/g, wikiLinkText)
        .replace(/\[([^\[\]\r\n]*)\]\((?:[^()\r\n]|\([^()\r\n]*\))*\)/g, ' $1 ')
        .replace(/’/g, "'")
        .toLowerCase()
        .normalize('NFC');

    return normalized.match(tokens) ?? [];
}

// Accumulate each note into the scan without retaining its text
export function addNoteWords(counts: Map<string, number>, content: string, settings: WordExclusions) {
    if (settings.excludeProperties) content = content.replace(properties, '');

    for (const word of wordsIn(content)) {
        counts.set(word, (counts.get(word) ?? 0) + 1);
    }
}

// Apply the selected exclusions once after all notes have been counted
export function applyExclusions(counts: Map<string, number>, settings: WordExclusions) {
    if (settings.excludeNumbers || settings.excludeTags) {
        for (const word of counts.keys()) {
            if (settings.excludeNumbers && /^\p{N}+$/u.test(word)) counts.delete(word);
            if (settings.excludeTags && word.startsWith('#')) counts.delete(word);
        }
    }

    if (settings.excludeCommonWords) {
        for (const word of commonWords) counts.delete(word);
    }

    for (const line of settings.customExcludedWords.split('\n')) {
        const words = wordsIn(line);
        if (words.length === 1) counts.delete(words[0]);
    }
}
