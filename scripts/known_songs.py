"""
The songs many people know, for worker/knownSongs.ts: title, who it is by, and in how many languages Wikipedia and its
sisters write about it. From Wikidata's query service, which is made for programs (CC0, free for any use); about 50 questions,
a few seconds apart. Made once and kept in the repository; made again only when somebody runs this:

  python3 -I scripts/known_songs.py worker/knownSongs.data.ts
"""
import json
import re
import sys
import time
import unicodedata
import urllib.parse
import urllib.request

# A single, a song, a musical work that is one, a song released as a single, a recorded track.
KINDS = ["Q134556", "Q7366", "Q105543609", "Q2188189", "Q7302866"]
# Hindi, Punjabi, Urdu, Tamil, Telugu: hardly any of theirs is written about in many languages, so each one counts.
LANGUAGES = ["Q1568", "Q58635", "Q1617", "Q5885", "Q8097"]
LEAST = 7


def ask(query):
    body = urllib.parse.urlencode({"query": query, "format": "json"}).encode()
    request = urllib.request.Request("https://query.wikidata.org/sparql", data=body, headers={"User-Agent": "Fretboard/1.0", "Accept": "application/sparql-results+json"})
    for wait in (10, 30, None):
        try:
            return json.loads(urllib.request.urlopen(request, timeout=70).read())["results"]["bindings"]
        except Exception:
            if wait is None:
                raise
            time.sleep(wait)


item = lambda row: row["s"]["value"].rsplit("/", 1)[1]


def songs():
    """{ item: { l: languages, t: title, a: [artists] } }"""
    fame = {}
    for kind in KINDS:
        for row in ask(f"SELECT ?s ?l WHERE {{ ?s wdt:P31 wd:{kind}; wikibase:sitelinks ?l. FILTER(?l>={LEAST}) }}"):
            fame[item(row)] = int(row["l"]["value"])
        time.sleep(3)
    for language in LANGUAGES:
        kinds = " ".join(f"wd:{k}" for k in KINDS)
        for row in ask(f"SELECT ?s ?l WHERE {{ ?s wdt:P407 wd:{language}; wdt:P175 ?a; wikibase:sitelinks ?l. VALUES ?k {{ {kinds} }} ?s wdt:P31 ?k. FILTER(?l>=1) }}"):
            fame[item(row)] = int(row["l"]["value"])
        time.sleep(3)
    # (A name that is the same in every language is kept once, as "mul", and not in English.)
    out, ids = {}, sorted(fame)
    for at in range(0, len(ids), 500):
        some = " ".join(f"wd:{i}" for i in ids[at : at + 500])
        for row in ask(f'SELECT ?s ?t ?an WHERE {{ VALUES ?s {{ {some} }} ?s wdt:P175 ?a. ?s rdfs:label ?t. FILTER(lang(?t) IN ("en", "mul")) ?a rdfs:label ?an. FILTER(lang(?an) IN ("en", "mul")) }}'):
            one = out.setdefault(item(row), {"l": fame[item(row)], "t": row["t"]["value"], "a": []})
            if row["an"]["value"] not in one["a"]:
                one["a"].append(row["an"]["value"])
        time.sleep(1.5)
    return out


def words(text):
    """wordsOf in src/lib/spelling.ts."""
    text = re.sub("[\u0300-\u036f]", "", unicodedata.normalize("NFKD", text)).lower()
    return [w for w in re.split(r"[\W_]+", re.sub("['’`]", "", text)) if w]


def sound(word):
    """sound in src/lib/spelling.ts; worker/knownSongs.test.ts holds the two together."""
    if not re.fullmatch("[a-z0-9]+", word):
        return word
    w = word
    for what, by in [("ph", "f"), ("ck|q", "k"), ("c(?=[eiy])", "s"), ("c(?!h)", "k"), ("w", "v"), ("z", "s")]:
        w = re.sub(what, by, w)
    first = "a" if w[0] in "aeiou" else ""
    return first + re.sub(r"(.)\1+", r"\1", re.sub("[aeiouyh]", "", w)) or word


def lines(known):
    seen = set()
    for one in sorted(known, key=lambda s: (-s["l"], s["t"], s["a"])):
        title = re.sub(r"\s+", " ", re.sub(r"[(\[][^)\]]*[)\]]", " ", one["t"])).strip() or one["t"]
        # (At most the four first: a song with more is a charity's or a show's.)
        by = [re.sub(r"[\t\n|]", " ", a) for a in one["a"][:4]]
        line = f"{' '.join(map(sound, words(title)))}\t{title}\t{'|'.join(by)}"
        if words(title) and line not in seen:
            seen.add(line)
            yield f"{line}\t{one['l']}"


if __name__ == "__main__":
    text = "\n" + "\n".join(lines([s for s in songs().values() if s])) + "\n"
    with open(sys.argv[1], "w", encoding="utf-8") as out:
        out.write("/** Made by scripts/known_songs.py from Wikidata (CC0): sound, title, artists, languages. Not to be edited. */\n")
        out.write("export const KNOWN = " + json.dumps(text, ensure_ascii=False).replace("\u2028", " ").replace("\u2029", " ") + ";\n")
    print(text.count("\n") - 1, "songs")
