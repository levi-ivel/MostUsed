export interface WordExclusions {
    excludeProperties: boolean;
    excludeCodeBlocks: boolean;
    excludeNumbers: boolean;
    excludeCommonWords: boolean;
    commonWordsLanguage: keyof typeof commonWords;
    excludeTags: boolean;
    minimumWordLength: number;
    customExcludedWords: string;
}

const properties = /^\uFEFF?---[ \t]*\r?\n(?:[^\n]*\n)*?---[ \t]*(?:\r?\n|$)/;
const commonWords = {
    english: `the be to of and a an in that have has had i me my we our you your they their them
        is are was were been being it its he she him her us for on with at by from as or but not
        this these those what which who whom if then so than too very just about can could will
        would should may might must do does did done doing get got getting no yes all any some
        each every both few more most other into over such only own same also how after before
        well way even back now one two new first last many here there when where why up down out off`.split(/\s+/),
    dutch: `de het een en van ik te dat die in is was op met voor niet aan om ook als bij je door
        tot over naar uit zo we ze hij er maar geen heb hoe nu kan werd zijn heeft haar dit dan
        of nog wat wordt worden mijn jij zij wij hun deze al had ben meer zou kunnen`.split(/\s+/),
    german: `der die das und in zu den von mit ist im für auf nicht auch als an dem des da aus
        bei es wenn eine ein einem einer hat sich werden war sind oder nach noch wie ich du er
        sie wir ihr mir uns diese dieser so dass aber was nur haben kann zum zur am`.split(/\s+/),
    french: `le la les de des du et en un une que qui à au aux dans sur pour pas plus ce cette ces
        mon ton son ma ta sa mes tes ses est sont je tu il elle on nous vous ils elles avec ne se
        ou par mais comme être avoir a ont était aussi tout c'est`.split(/\s+/),
    spanish: `el la los las de un una en y que a del al con por para como su sus esta este eso esa
        estos estas ser es era fue son yo tú él ella nosotros ellos ellas se no o pero más también
        lo está hay si ya cuando ha han todo muy qué`.split(/\s+/)
};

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

    if (settings.excludeCodeBlocks && (content.includes('```') || content.includes('~~~'))) {
        let fence = '';
        let quoteDepth = 0;
        let listIndent = 0;
        const lines = content.split(/\r?\n/).filter(line => {
            const quote = /^(?:[ \t]*> ?)+/.exec(line)?.[0] ?? '';
            const depth = quote ? quote.split('>').length - 1 : 0;
            if (fence && depth > quoteDepth) return false;

            const body = line.slice(quote.length).replace(/\t/g, '    ');
            const indent = body.search(/\S/);
            if (depth !== quoteDepth || (indent !== -1 && indent < listIndent)) {
                fence = '';
                listIndent = 0;
            }
            quoteDepth = depth;

            if (!fence) {
                const item = /^ *(?:[-+*]|\d{1,9}[.)]) +/.exec(body);
                if (item) listIndent = item[0].length;
            }

            const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(body.slice(listIndent));
            if (!marker) return !fence;

            const [, delimiter, info] = marker;
            if (!fence) {
                if (delimiter.startsWith('`') && info.includes('`')) return true;
                fence = delimiter;
            } else if (delimiter.startsWith(fence) && !info.trim()) {
                fence = '';
            }
            return false;
        });
        content = lines.join('\n');
    }

    for (const word of wordsIn(content)) {
        counts.set(word, (counts.get(word) ?? 0) + 1);
    }
}

// Apply the selected exclusions once after all notes have been counted
export function applyExclusions(counts: Map<string, number>, settings: WordExclusions) {
    const { excludeNumbers, excludeTags, minimumWordLength } = settings;
    if (excludeNumbers || excludeTags || minimumWordLength > 1) {
        for (const word of counts.keys()) {
            if (excludeTags && word.startsWith('#')) {
                counts.delete(word);
            } else if (excludeNumbers && /^\p{N}+$/u.test(word)) {
                counts.delete(word);
            } else if (minimumWordLength > 1) {
                const length = word.match(/[\p{L}\p{N}]/gu)?.length ?? 0;
                if (length < minimumWordLength) counts.delete(word);
            }
        }
    }

    if (settings.excludeCommonWords) {
        const list = commonWords[settings.commonWordsLanguage] ?? commonWords.english;
        for (const word of list) counts.delete(word);
    }

    for (const line of settings.customExcludedWords.split('\n')) {
        const words = wordsIn(line);
        if (words.length === 1) counts.delete(words[0]);
    }
}
