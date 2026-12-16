"""Build the two offline HTML readers from the release Markdown (Python 3)."""
from pathlib import Path
import html
import re

ROOT = Path(__file__).resolve().parents[1]


def inline(text):
    tokens = []

    def stash(value):
        tokens.append(value)
        return f'\x00{len(tokens) - 1}\x00'

    text = re.sub(r'`([^`]+)`', lambda m: stash('<code>' + html.escape(m[1]) + '</code>'), text)

    def link(match):
        label, target = match[1], match[2]
        target = target.replace('PRODUCT-BOOK.md', 'index.html').replace('PROTOTYPE.md', 'prototype.html')
        if target.startswith('prototype/'):
            target = 'https://gitverse.ru/PanichevSam/Advertising_module_for_video_platforms/content/master/09.12/' + target
        attrs = ' target="_blank" rel="noopener"' if target.startswith('http') else ''
        return stash(f'<a href="{html.escape(target, quote=True)}"{attrs}>{html.escape(label)}</a>')

    text = re.sub(r'\[([^\]]+)\]\(([^)]+)\)', link, text)
    text = html.escape(text)
    text = re.sub(r'\*\*(.+?)\*\*', r'<strong>\1</strong>', text)
    text = re.sub(r'(?<!\*)\*([^*]+)\*(?!\*)', r'<em>\1</em>', text)
    for i in range(len(tokens) - 1, -1, -1):
        token = tokens[i]
        text = text.replace(f'\x00{i}\x00', token)
    return text


def render(markdown):
    lines = markdown.splitlines()
    output, headings = [], []
    index = 0
    anchor = None
    while index < len(lines):
        line = lines[index].strip()
        index += 1
        if not line:
            continue
        match = re.fullmatch(r'<a id="([a-z0-9-]+)"></a>', line)
        if match:
            anchor = match[1]
            continue
        if line.startswith('```'):
            language = line[3:]
            code = []
            while index < len(lines) and not lines[index].startswith('```'):
                code.append(lines[index])
                index += 1
            index += 1
            output.append('<div class="code-block"><span>' + html.escape(language or 'код') + '</span><pre><code>' + html.escape('\n'.join(code)) + '</code></pre></div>')
            continue
        match = re.match(r'^(#{1,4}) (.+)', line)
        if match:
            level, title = len(match[1]), match[2]
            element_id = anchor or f'heading-{index}'
            anchor = None
            if level in (2, 3):
                headings.append((level, element_id, re.sub(r'\*|`', '', title)))
            output.append(f'<h{level} id="{element_id}">{inline(title)}</h{level}>')
            continue
        if line.startswith('!['):
            image = re.fullmatch(r'!\[([^\]]*)\]\(([^)]+)\)', line)
            if image and not image[2].endswith('cover.svg'):
                output.append(f'<figure><a href="{html.escape(image[2], quote=True)}" target="_blank" rel="noopener"><img loading="lazy" src="{html.escape(image[2], quote=True)}" alt="{html.escape(image[1], quote=True)}"></a></figure>')
            continue
        if line.startswith('|'):
            rows = [line]
            while index < len(lines) and lines[index].strip().startswith('|'):
                rows.append(lines[index].strip())
                index += 1
            data = [[c.strip() for c in r.strip('|').split('|')] for r in rows]
            data = [r for r in data if not all(re.fullmatch(r':?-+:?', c) for c in r)]
            content = '<div class="table-scroll" tabindex="0" role="region" aria-label="Таблица"><table><thead><tr>'
            content += ''.join('<th scope="col">' + inline(c) + '</th>' for c in data[0]) + '</tr></thead><tbody>'
            content += ''.join('<tr>' + ''.join('<td>' + inline(c) + '</td>' for c in row) + '</tr>' for row in data[1:])
            output.append(content + '</tbody></table></div>')
            continue
        if line.startswith('> '):
            output.append('<blockquote>' + inline(line[2:]) + '</blockquote>')
            continue
        ordered = re.match(r'^\d+\. ', line)
        if line.startswith('- ') or ordered:
            tag = 'ol' if ordered else 'ul'
            items = [re.sub(r'^(?:\d+\.|-) ', '', line)]
            while index < len(lines) and re.match(r'^\d+\. ' if ordered else r'^- ', lines[index].strip()):
                items.append(re.sub(r'^(?:\d+\.|-) ', '', lines[index].strip()))
                index += 1
            output.append(f'<{tag}>' + ''.join('<li>' + inline(item) + '</li>' for item in items) + f'</{tag}>')
            continue
        content = [line]
        while index < len(lines) and lines[index].strip() and not re.match(r'^(?:#|\||!\[|<a |```|> |\d+\. |- )', lines[index].strip()):
            content.append(lines[index].strip())
            index += 1
        paragraph = ' '.join(content)
        css = ' class="back-link"' if paragraph == '[К содержанию](#contents)' else ''
        output.append('<p' + css + '>' + inline(paragraph) + '</p>')
    return '\n'.join(output), headings


def build(source, target, label, active):
    body, headings = render((ROOT / source).read_text(encoding='utf-8'))
    nav = []
    for level, anchor, title in headings:
        if anchor == 'contents':
            continue
        nav.append(f'<a class="toc-link depth-{level}" href="#{anchor}">{html.escape(title)}</a>')
    pages = [('index.html', 'Продуктовая книга', 'book'), ('prototype.html', 'Инструкция MVP', 'prototype')]
    tabs = ''.join(f'<a href="{url}"' + (' aria-current="page"' if key == active else '') + f'>{name}</a>' for url, name, key in pages)
    result = f'''<!doctype html>
<html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="theme-color" content="#f5f2e9"><meta name="description" content="План запуска: продуктовая книга и инструкция рабочего MVP команды 101.">
<title>{label} · План запуска</title><link rel="icon" href="assets/favicon.svg" type="image/svg+xml"><link rel="stylesheet" href="assets/reader.css"></head>
<body><a class="skip-link" href="#article">К тексту</a><div class="reading-progress" aria-hidden="true"></div>
<header class="topbar"><a class="brand" href="index.html"><span class="brand-mark" aria-hidden="true">///</span>План запуска</a><nav class="page-tabs" aria-label="Документы">{tabs}</nav><a class="mvp-button" href="https://plan-zapuska-101.vercel.app/" target="_blank" rel="noopener">Открыть MVP ↗</a><button class="menu-toggle" aria-expanded="false" aria-controls="sidebar">Содержание</button></header>
<div class="layout"><aside id="sidebar" class="sidebar" aria-label="Навигация по документу"><p class="sidebar-label">В ЭТОМ ДОКУМЕНТЕ</p><label class="search-label" for="section-search">Найти раздел</label><input id="section-search" type="search" placeholder="Например, Telegram" autocomplete="off"><span id="search-count" class="search-count" aria-live="polite"></span><nav class="toc" aria-label="Разделы">{''.join(nav)}</nav><div class="downloads"><a href="Product-Book-101-09-12.pdf">Книга в PDF ↓</a><a href="Product-Book-101-09-12.docx">Книга в Word ↓</a><a href="{source}">Исходник Markdown ↓</a></div><p class="sidebar-date">Команда 101 · 09.12.2026</p></aside>
<main id="article" class="article"><div class="eyebrow"><span></span>Рабочий MVP · Команда 101</div>{body}<footer class="article-footer"><span>План запуска</span><a href="#article">К началу ↑</a></footer></main></div><script src="assets/reader.js" defer></script></body></html>'''
    (ROOT / target).write_text(result, encoding='utf-8')
    print(target, len(headings), 'navigation entries')


if __name__ == '__main__':
    build('PRODUCT-BOOK.md', 'index.html', 'Продуктовая книга', 'book')
    build('PROTOTYPE.md', 'prototype.html', 'Инструкция MVP', 'prototype')
