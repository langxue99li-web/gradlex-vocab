#!/usr/bin/env python3
"""Build the public word list from ECDICT CSV and a WordNet 3.0 ZIP."""
import argparse
import csv
import json
import re
from pathlib import Path
from zipfile import ZipFile

HEADWORD = re.compile(r"[a-z]+(?:[-' ][a-z]+)*")
SENSE = re.compile(r"^((?:[a-z]+\.){1,3})\s*(.+)$")
FORMS = {'p': '过去式', 'd': '过去分词', 'i': '现在分词', '3': '第三人称单数',
         'r': '比较级', 't': '最高级', 's': '复数'}
SECTIONS = ['考研词汇', '常用补充']


def meanings(text):
    result = []
    for line in filter(None, map(str.strip, text.split(r'\n'))):
        found = SENSE.match(line)
        result.append(list(found.groups()) if found else ['', line])
    return result


def rank(value):
    return int(value) if value.isdecimal() and int(value) > 0 else 10**9


def maskable(sentence, word, forms):
    return bool(re.search(r"(?<![A-Za-z'])" + re.escape(word) + r"(?![A-Za-z'])", sentence, re.I)) and not any(
        re.search(r"(?<![A-Za-z'])" + re.escape(form) + r"(?![A-Za-z'])", sentence, re.I)
        for _, form in forms if form.lower() != word
    )


def enrich_wordnet(words, archive):
    synsets = {}
    with ZipFile(archive) as wordnet:
        for file in ('noun', 'verb', 'adj', 'adv'):
            for line in wordnet.read('wordnet/data.' + file).decode('ascii').splitlines():
                metadata, found, gloss = line.partition(' | ')
                if not found or not metadata[0].isdigit():
                    continue
                fields = metadata.split()
                end = 4 + 2 * int(fields[3], 16)
                lemmas = [term.lower().replace('_', ' ') for term in fields[4:end:2]]
                pointers = [fields[i:i+4] for i in range(end + 1, end + 1 + 4 * int(fields[end]), 4)]
                key = (fields[2].replace('s', 'a'), fields[0])
                synsets[key] = lemmas, pointers, re.findall(r'"([^"\n]{12,180})"', gloss)
    by_word = {w['w']: w for w in words}
    for lemmas, pointers, examples in synsets.values():
        for i, lemma in enumerate(lemmas, 1):
            word = by_word.get(lemma)
            if word is None:
                continue
            for example in examples:
                if len(word.get('sent', [])) < 2 and maskable(example, lemma, word.get('form', [])):
                    pair = [example, '']
                    if pair not in word.setdefault('sent', []):
                        word['sent'].append(pair)
            for symbol, offset, pos, source_target in pointers:
                if symbol not in {'+', '!'} or int(source_target[:2], 16) != i:
                    continue
                target = int(source_target[2:], 16)
                other = synsets.get((pos.replace('s', 'a'), offset))
                if other is None or not 1 <= target <= len(other[0]):
                    continue
                related = other[0][target-1]
                if related in by_word and related != lemma:
                    field = 'family' if symbol == '+' else 'opposites'
                    links = word.setdefault(field, [])
                    if related not in links and len(links) < 16:
                        links.append(related)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('ecdict', type=Path)
    parser.add_argument('wordnet', type=Path)
    parser.add_argument('--out', type=Path, default=Path('data/words.json'))
    args = parser.parse_args()
    selected = {section: {} for section in SECTIONS}
    with args.ecdict.open(encoding='utf-8-sig', newline='') as source:
        for row in csv.DictReader(source):
            name = row['word'].lower()
            tags = set(row['tag'].split())
            if not HEADWORD.fullmatch(name) or not row['translation'].strip():
                continue
            if 'ky' in tags:
                selected[SECTIONS[0]][name] = row
            elif tags & {'cet4', 'cet6'} or rank(row['bnc']) <= 3000:
                previous = selected[SECTIONS[1]].get(name)
                if previous is None or row['word'] == name:
                    selected[SECTIONS[1]][name] = row
    words = []
    for section in SECTIONS:
        count = 0
        items = sorted(selected[section].items(), key=lambda item: (rank(item[1]['bnc']), rank(item[1]['frq']), item[0]))
        for name, row in items:
            if section == SECTIONS[1] and name in selected[SECTIONS[0]]:
                continue
            word = dict(w=name, sec=section, unit=count // 100 + 1, ipa=row['phonetic'], pos=meanings(row['translation']))
            english = [s.strip() for s in row['definition'].split(r'\n') if s.strip()]
            if english:
                word['en'] = english
            forms = []
            for item in row['exchange'].split('/'):
                key, _, form = item.partition(':')
                form = form.strip()
                if key in FORMS and HEADWORD.fullmatch(form.lower()):
                    forms.append([FORMS[key], form])
            if forms:
                word['form'] = forms
            words.append(word)
            count += 1
    enrich_wordnet(words, args.wordnet)
    output = lambda record: json.dumps(record, ensure_ascii=False, separators=(',', ':'))
    meta = dict(title='研词阶 · 考研词汇', count=len(words), sections=SECTIONS, examples='Princeton WordNet 3.0')
    args.out.write_text('{"meta":' + output(meta) + ',"words":[\n' + ',\n'.join(map(output, words)) + '\n]}\n',
                        encoding='utf-8', newline='\n')
    with ZipFile(args.wordnet) as wordnet:
        args.out.with_name('WORDNET-LICENSE.txt').write_bytes(wordnet.read('wordnet/LICENSE'))
    print(f'{len(words)} words, {sum(bool(w.get("sent")) for w in words)} with examples, '
          f'{sum(bool(w.get("family")) for w in words)} with derivations')


if __name__ == '__main__':
    main()
