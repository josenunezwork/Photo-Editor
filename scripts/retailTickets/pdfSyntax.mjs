// Extracted from campaignEditions/core PDF structural validator.
import { requireThat } from '../dataMerge/core.mjs';
const WHITE = /[\x00\t\n\f\r ]/u;
const DELIMITER = /[\x00\t\n\f\r ()<>[\]{}/%]/u;
const FORBIDDEN = new Set(['JavaScript', 'JS', 'Launch', 'EmbeddedFile', 'EmbeddedFiles', 'Filespec', 'EF', 'AF', 'OpenAction', 'AA', 'Action', 'RichMedia',
    'Rendition', 'GoToR', 'SubmitForm', 'ImportData', 'URI', 'Annots', 'ObjStm', 'XRef', 'Encrypt', 'Prev', 'XRefStm']);
/** A bounded tokenizer for the non-stream objects emitted by local Chromium's PDF printer. */
export class PdfCursor {
    input;
    budget;
    at = 0;
    constructor(input, budget = { tokens: 0 }) {
        this.input = input;
        this.budget = budget;
    }
    space() {
        while (this.at < this.input.length) {
            if (WHITE.test(this.input[this.at])) {
                this.at++;
                continue;
            }
            if (this.input[this.at] === '%') {
                while (this.at < this.input.length && !/[\r\n]/u.test(this.input[this.at]))
                    this.at++;
                continue;
            }
            break;
        }
    }
    word() {
        const start = this.at;
        while (this.at < this.input.length && !DELIMITER.test(this.input[this.at]))
            this.at++;
        requireThat(this.at > start, 'invalid-pdf-token');
        return this.input.slice(start, this.at);
    }
    value(depth = 0) {
        requireThat(depth <= 32 && ++this.budget.tokens <= 200_000, 'pdf-syntax-work-cap');
        this.space();
        const ch = this.input[this.at];
        if (ch === '/') {
            this.at++;
            const start = this.at;
            while (this.at < this.input.length && !DELIMITER.test(this.input[this.at]))
                this.at++;
            const encoded = this.input.slice(start, this.at);
            requireThat(encoded.length <= 512 && !/#(?![\da-fA-F]{2})/u.test(encoded), 'invalid-pdf-name');
            const value = encoded.replace(/#([\da-fA-F]{2})/gu, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
            requireThat(!FORBIDDEN.has(value), 'active-or-unsupported-pdf-object');
            return { kind: 'name', value };
        }
        if (ch === '(') {
            this.at++;
            let nesting = 1;
            while (this.at < this.input.length && nesting) {
                const item = this.input[this.at++];
                if (item === '\\') {
                    this.at++;
                    continue;
                }
                if (item === '(')
                    nesting++;
                if (item === ')')
                    nesting--;
                requireThat(nesting <= 32, 'pdf-string-depth-cap');
            }
            requireThat(nesting === 0, 'unterminated-pdf-string');
            return { kind: 'string' };
        }
        if (ch === '<' && this.input[this.at + 1] !== '<') {
            this.at++;
            const end = this.input.indexOf('>', this.at);
            requireThat(end >= this.at && /^[\da-fA-F\s]*$/u.test(this.input.slice(this.at, end)), 'invalid-pdf-hex-string');
            this.at = end + 1;
            return { kind: 'string' };
        }
        if (ch === '[') {
            this.at++;
            const items = [];
            this.space();
            while (this.input[this.at] !== ']') {
                requireThat(this.at < this.input.length && items.length < 20_000, 'invalid-pdf-array');
                items.push(this.value(depth + 1));
                this.space();
            }
            this.at++;
            return { kind: 'array', items };
        }
        if (this.input.startsWith('<<', this.at)) {
            this.at += 2;
            const entries = new Map();
            this.space();
            while (!this.input.startsWith('>>', this.at)) {
                requireThat(entries.size < 4096, 'pdf-dictionary-cap');
                const key = this.value(depth + 1);
                requireThat(key && typeof key === 'object' && key.kind === 'name' && !entries.has(key.value), 'duplicate-or-invalid-pdf-key');
                entries.set(key.value, this.value(depth + 1));
                this.space();
            }
            this.at += 2;
            return { kind: 'dict', entries };
        }
        const word = this.word();
        if (word === 'true' || word === 'false')
            return word === 'true';
        if (word === 'null')
            return null;
        requireThat(/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/u.test(word), 'unsupported-pdf-token');
        const number = Number(word);
        requireThat(Number.isFinite(number), 'invalid-pdf-number');
        const saved = this.at;
        this.space();
        const reference = this.input.slice(this.at).match(/^(\d+)\s+R(?=[\s\]>/]|$)/u);
        if (reference) {
            requireThat(Number.isSafeInteger(number) && number > 0 && reference[1] === '0', 'invalid-pdf-reference');
            this.at += reference[0].length;
            return { kind: 'ref', id: number };
        }
        this.at = saved;
        return number;
    }
}
export function dictionary(value) {
    requireThat(value && typeof value === 'object' && value.kind === 'dict', 'pdf-dictionary-required');
    return value;
}
export function reference(value) {
    requireThat(value && typeof value === 'object' && value.kind === 'ref', 'pdf-reference-required');
    return value.id;
}
export function name(value) {
    requireThat(value && typeof value === 'object' && value.kind === 'name', 'pdf-name-required');
    return value.value;
}
