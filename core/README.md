# China Map Core

The general part of a static web map of a topic across Greater China: the map, the panel, search, languages and the build. It says nothing of what a map is about. Each map adds that in a folder of its own, `topic/`.

Plain HTML, CSS and JavaScript drawing one SVG, and Python 3 with the standard library for the build. No framework, no map library, no server code, nothing to install.

## What it gives a map

- Provinces, cities and counties, each level loaded when it is opened.
- Entries as dots, in up to four categories, with a page for each entry, place and collection.
- Two-level classifications of the entries, with overviews.
- Provinces shaded by a figure, and areas tinted on the map with their boundaries.
- English, Simplified and Traditional Chinese. Traditional is converted from Simplified by the build.
- Search by Chinese name in either script, English name, pinyin and former name.
- Light and dark themes, layouts for wide screens and phones, and addresses that can be shared.
- A build that checks the data and stops at a mistake.

## How a map uses it

This folder is `core/` in the map's repository, beside the map's own files:

```
index.html     the page: its title and starting words, and which of the topic's scripts it loads
build.py       runs the build
core/          this folder
  js/ css/     the page's scripts and styles
  scripts/     the build, the conversion to Traditional Chinese, and the importers of places
  data/        places, boundaries, conversion tables, the general interface text
topic/         what the map is about
  js/ css/     its settings, the parts it adds to pages, and its colours
  scripts/     topic.py: its categories, records and pages
  data/        its entries, their sources, its interface text
built/         what the page loads, written by the build; not edited
```

It cannot be opened or built by itself, as it needs a `topic/`.

A topic must have:

- `topic/js/settings.js`, which sets `window.AtlasSettings`: the categories and what else the page is told. Anything more a topic adds to pages is a part in `window.AtlasTopic`; the comment "the topic" in `core/js/app.js` lists what a part may give.
- `topic/css/style.css`, with a colour for each category.
- `topic/scripts/topic.py`, whose names and functions the build uses as `topic`.
- In `topic/data/`: its entries, `works.json` (their sources), `text.json` (its interface text), and the names, readings and links of the entries.

`build.py` is short: it puts `core/scripts/` and `topic/scripts/` on Python's path and calls `builder.build(topic, sys.argv[1:])`. Then:

```bash
python3 build.py            # write built/, and refresh the asset hashes in index.html
python3 build.py --check    # fail if built/ is out of date
```

The build stops if a file here has a word of the topic (`WORDS` in `topic.py`) or needs one of the topic's files.

`<html data-store="…">` in `index.html` names the map in the visitor's browser, where the chosen language, theme and layout are remembered. Give each map a name of its own.

## Sources

`core/data/works.json` lists them, and the page credits them:

- **Boundaries:** DataV GeoAtlas, and for Taiwan the National Land Surveying and Mapping Center.
- **English names of places:** Wikidata; for Taiwan, the boundary file named above.
- **Pinyin:** pinyin-data and phrase-pinyin-data.
- **Conversion to Traditional Chinese:** the dictionaries of [OpenCC](https://github.com/BYVoid/OpenCC).

The data is offered as it is. It may contain mistakes or be out of date.

## Licence

Copyright (C) 2026 the China Maps contributors.

- **Code** (`js/`, `css/`, `scripts/`): the GNU General Public License, version 3. See `LICENSE`.
- **Data** (`data/`): Creative Commons Attribution-NonCommercial-ShareAlike 4.0 International, with credit to China Map Core. See `LICENSE-DATA`.
- **Exception:** the conversion tables in `data/hant.json` come from OpenCC and remain under the Apache License 2.0. See `LICENSE-OPENCC`.

Material from Taiwan's open government data is used under the Open Government Data License, version 1.0.
