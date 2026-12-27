import { MAX_SUBJECT_NAME_LENGTH } from './config.js';

/** Separator between a tracker id and a subject key in card/layout ids. */
export const SUBJECT_CARD_SEPARATOR = '::';

/**
 * Cleans a subject name coming from settings or the AI: collapses whitespace,
 * trims and caps the length.
 * @param {any} value
 * @returns {string}
 */
export function cleanSubjectName(value) {
    if (typeof value === 'number') value = String(value);
    if (typeof value !== 'string') return '';
    return value
        .replace(/[\u0000-\u001f\u007f]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, MAX_SUBJECT_NAME_LENGTH)
        .trim();
}

/**
 * Stable identity of a subject, used to match names across replies
 * (case- and spacing-insensitive, keeps non-Latin scripts).
 * @param {any} value
 * @returns {string}
 */
export function subjectNameKey(value) {
    const name = cleanSubjectName(value);
    if (!name) return '';
    return name
        .normalize('NFC')
        .toLowerCase()
        .replace(new RegExp(SUBJECT_CARD_SEPARATOR, 'g'), ':')
        .slice(0, MAX_SUBJECT_NAME_LENGTH)
        .trim();
}

/**
 * @param {string} trackerId
 * @param {string} subjectKey
 */
export function subjectCardId(trackerId, subjectKey) {
    return `${trackerId}${SUBJECT_CARD_SEPARATOR}${subjectKey}`;
}

/**
 * Extracts the tracker id from a card id (`tr_1` or `tr_1::max`).
 * @param {string} cardId
 */
export function cardBaseId(cardId) {
    const text = String(cardId ?? '');
    const index = text.indexOf(SUBJECT_CARD_SEPARATOR);
    return index === -1 ? text : text.slice(0, index);
}
