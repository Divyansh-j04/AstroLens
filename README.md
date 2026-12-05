# AstroLens

Upload a photo of a planet, nebula or star cluster. AstroLens recognises it, flies a 3D camera to it, shows a short fact card and a heatmap of what it looked at, and answers your questions from NASA and Wikipedia texts with numbered sources. You can also type where to go ("the red planet", "M42", even "jupitr").

**Live page:** https://astrolens-rho.vercel.app · **Code:** https://github.com/Divyansh-j04/AstroLens · Started as a course project for CSE471 (Computer Vision) and CSE472 (Natural Language Processing).

Everything works on the live page. Photo recognition, typed commands and the chat's search run **in your browser** (the models are downloaded once, then cached); only the chat's final answer comes from a small Vercel function, which holds the language model's key so it never reaches the page.

## How it works

```mermaid
flowchart LR
    U[User] -->|photo / typed text / question| P[Page: React + Three.js<br>Vercel]
    P --> C[In the browser: EfficientNet-B0<br>+ heatmap, ONNX]
    P --> M[In the browser: MiniLM 8-bit<br>nicknames + 1,961 text chunks]
    P -->|POST /api/chat: question + 5 chunk ids| F[Vercel function<br>holds the Groq key]
    F -->|5 numbered chunks + rules| L[Language model<br>gpt-oss-20b on Groq]
```

The same models also run on a FastAPI server (`backend/`), which is what you get when you [run it locally](#run-it-locally). The browser version gives the same answers; see the results below.

- **Recognising photos (Computer Vision):** EfficientNet-B0, fine-tuned by transfer learning. Below a confidence threshold it says "not one of my known objects" instead of guessing. A face detector (YuNet) also rejects photos of people: the classifier only knows its 14 objects, and to it a close-up face (a rounded, shaded shape with features stacked like cloud bands) looks most like Jupiter. Grad-CAM shows which part of the photo decided the answer.
- **Answering questions (NLP, retrieval-augmented generation):** the question is turned into a MiniLM embedding (MiniLM fine-tuned on astronomy questions by contrastive learning), the 5 closest paragraphs are found, and the language model may answer only from them, citing [1], [2]. If they don't hold the answer, it says "I don't know from my sources."
- **Typed commands (NLP):** text is compared with every object's name and nicknames by meaning (MiniLM) and by spelling, then the page flies there, asks "did you mean", or treats the text as a question. A single word is matched by spelling only: to MiniLM the names of different planets mean almost the same, so "pluto" (not in AstroLens) used to fly to Neptune; now it is asked in the chat.
- **3D scene:** 8,834 real stars, the Solar System with 16 moons, and nebulae and clusters at their real sky positions. The normal view is compressed; the **True distances** switch puts everything at its real distance, and the zoom (wheel or + / −) travels from the moons out past the farthest cluster.

## Results

Every number comes from a file in [`ml/results/`](ml/results), written by the script that measured it.

| What | Result | Source |
| --- | --- | --- |
| Photo recognition, test set (189 photos, 14 objects) | 93.1% top-1, 98.4% top-3, macro F1 0.919 | `metrics.json` |
| Out-of-scope photos rejected ("not one of my objects") | 40 of 66 (all 18 everyday photos) | `metrics.json` |
| Photos of people (77, mostly close-up faces) wrongly accepted as space objects: confidence check only / with the face check | 5 / 1 | `face_check.json` |
| Space test photos rejected by the face check | 0 of 189 | `face_check.json` |
| Chat: answer among the top 5 retrieved paragraphs | 38 of 38 questions | `rag_eval_summary.json` |
| Chat: questions the texts cannot answer, refused | 12 of 12 | `rag_eval_summary.json` |
| Chat: answers containing the expected fact / citing a source | 36 of 38 / 38 of 38 | `rag_eval_summary.json` |
| Typed commands sent to the right object | 41 of 47 | `rag_eval_summary.json` |
| Things AstroLens doesn't have (20, e.g. Pluto, Sirius, Andromeda) flown to a wrong object | 1 of 20 (proxima centauri, to Omega Centauri) | `rag_eval_summary.json` |
| Search fine-tuning, 32 hand-written questions on unseen documents: right paragraph first / in top 5 | 5 → 10 / 16 → 19 | `retrieval_compare.json` |

**The live page (browser version)** gives the same answers as the server:

| What | Result | Source |
| --- | --- | --- |
| Test photos with the same top guess and the same "unknown" decision as PyTorch | 189 of 189 | `browser_check.json` |
| Typed commands: same decision as Python on the same model (47 phrases + 20 things AstroLens lacks) / sent to the right object | 67 of 67 / 42 of 47 | `browser_check.json` |
| Chat search: same 5 paragraphs as Python (any order) | 70 of 70 | `browser_check.json` |
| Face check: same decision as Python (189 test photos + 77 photos of people) | 266 of 266 | `browser_check.json` |
| Time in the browser, median: photo to answer (with the face check) / typed command / chat search | 242 ms / 7.1 ms / 17.9 ms | `browser_check.json` |
| Live site check: Saturn photo, cat photo, a portrait the classifier alone took for Jupiter, "the red planet", a chat answer with sources, an off-topic question refused, "pluto" not flown anywhere | 7 of 7 | `live_check.json` |
| Live site check: responses scanned for the Groq key / containing it | 63 / 0 | `live_check.json` |

Six of the 20 objects (Ring, Horsehead, Pleiades, Beehive, M13, Omega Centauri) had too few free-licence photos to train on; they are in the scene and the chat, but the classifier does not recognise them.

## Run it locally

Requirements: Python 3.12, Node.js 22, and a free [Groq](https://console.groq.com) API key for the chat.

```powershell
# Server
py -3.12 -m venv .venv
.venv\Scripts\Activate.ps1
pip install -r backend\requirements.txt --only-binary=:all:
copy .env.example .env                          # then put your GROQ_API_KEY in .env
cd backend; uvicorn app.main:app --reload       # http://localhost:8000/docs

# Page (second terminal)
cd frontend; npm install; npm run dev           # http://localhost:5173

# Tests
pytest tests
```

The trained weights are not in git. To classify photos locally, rebuild them (below) or copy `efficientnet_b0_noaug.pt` into `backend/weights/`. The chat's search index is built with the fine-tuned MiniLM (`backend/weights/minilm-astro/`): rebuild it with `finetune_embedder.py` (below), or switch to the original model with `python ml\scripts\build_index.py --model original`.

## Rebuild everything from scratch

```powershell
pip install -r ml\requirements.txt              # training libraries (see the file for the GPU build)
python ml\scripts\collect.py; python ml\scripts\topup.py   # download candidate images (time-limited runs)
python ml\scripts\review_sheets.py sheets <class>          # review by eye, see the script's help
python ml\scripts\split.py                      # licence filter, duplicates, 70/15/15 split
python ml\scripts\train.py --no-augment         # the app's model (1.4 min on an RTX 4060)
python ml\scripts\train.py                      # comparison run with augmentation
python ml\scripts\evaluate.py                   # test-set results, threshold, unknown test
python ml\scripts\predict.py photo.jpg          # top 3 for any photo
python ml\scripts\fetch_face_model.py           # YuNet face detector (SHA-256 checked)
python ml\scripts\collect_people.py             # photos of people, a test set for the face check
python ml\scripts\eval_faces.py                 # face cut-off (from space photos) and its effect

python ml\scripts\collect_texts.py              # chat texts (Wikipedia, NASA)
python ml\scripts\make_pairs.py                 # training questions for the search model (Groq; resumes)
python ml\scripts\finetune_embedder.py          # fine-tune MiniLM (under 1 min on an RTX 4060)
python ml\scripts\eval_retrieval.py             # original vs fine-tuned search
python ml\scripts\build_index.py --model fine-tuned   # MiniLM index
python ml\scripts\eval_rag.py                   # chat and command evaluation
```

Browser checks (from `frontend/`, using the installed Microsoft Edge): `node scripts/check-phase1.mjs`, `check-phase3.mjs`, `check-phase4.mjs`; for the browser version, `python ml\scripts\export_browser_models.py` (builds the browser models) then `node scripts/check-browser.mjs classifier faces navigate search`; and `node scripts/check-live.mjs` against the live page (uses 2 Groq requests).

## Live demo from a laptop (server version)

Serves the page from your own running server instead of the browser models, for as long as the script runs:

```powershell
winget install Cloudflare.cloudflared           # once
python deploy\demo_tunnel.py                    # server + free Cloudflare tunnel + live page rebuilt to use it
```

It starts the server, opens a temporary public `https://<random>.trycloudflare.com` address to it (no Cloudflare account needed), rebuilds the Vercel page to call that address (needs `VERCEL_TOKEN` in `.env`), and stops everything on Ctrl+C. The address changes every run; the script rebuilds the page each time.

## Deploy

```powershell
python ml\scripts\fetch_face_model.py            # face detector, if not done yet
foreach ($p in 'classifier','faces','embedder','search') { python ml\scripts\export_browser_models.py --part $p }   # browser models and the chat function's data
python deploy\push_vercel.py                    # page + chat function -> Vercel (needs VERCEL_TOKEN and GROQ_API_KEY in .env)
```

`push_vercel.py` stores `GROQ_API_KEY` on Vercel as a sensitive (write-only) variable, builds the page, uploads it with the chat function and creates a production deployment. The function answers only this site's page, accepts paragraph ids rather than text, and limits each visitor to 6 questions a minute and 60 a day (`CHAT_PER_MINUTE`, `CHAT_PER_DAY`, `CHAT_GLOBAL_PER_DAY` on Vercel change this).

To deploy the server version instead, give the page a running server's address: `python deploy\push_vercel.py --api https://<server>`.

## Sources and licences

All training images, chat texts and scene pictures are free-licence (public domain, CC0, CC BY or CC BY-SA) and credited in [ml/data/SOURCES.md](ml/data/SOURCES.md). Planet textures: [Solar System Scope](https://www.solarsystemscope.com/textures/) (CC BY 4.0). Stars: HYG Database v4.1 (CC BY-SA 4.0).

## Limitations

- The classifier knows 14 objects. Other galaxies and nebulae often get a confident wrong guess instead of "not one of my objects". Photos of people are caught by the face check only when a face is clearly visible; crowds, artwork and faces that are covered or turned away can still be taken for a planet or nebula.
- Most training photos are processed archive images (Hubble, Webb, spacecraft); phone photos through a small telescope may score lower, and sideways photos are harder.
- The chat knows only its 124 documents, and answers depend on Groq's free service. Rate limits are counted per running copy of the Vercel function, so they are approximate; Groq's own daily limit is the final ceiling.
- The first photo or typed command downloads the browser models (16.1 MB classifier, 23.0 MB MiniLM; `browser_export_check.json`), so it is slow on a weak connection. The browser MiniLM is 8-bit, which changes one typed-command decision out of 47 compared with the server.
- The normal 3D view compresses sizes and distances; in the true view, small bodies and far pictures are drawn larger than real so they stay visible. The planets are where they really were when the page loaded (NASA JPL's approximate orbital elements, worked out in the browser) and stay there; they do not move along their orbits. In the normal view they sit at their real angle round the Sun on round, flat orbits; in the true view at their real position, while the orbit lines are still circles. Checked against NASA JPL Horizons, the planets are within 0.074 degrees of their real direction from the Sun (`positions_check.json`).
- The moons' orbits lie in their real planes (Uranus's moons round its tipped equator, Triton's steep backwards orbit), but where each moon is along its orbit is only approximate: JPL's satellite mean elements are for the year 2000, and carried forward they drift. Against Horizons, 6 of the 17 moons are within 6 degrees of their real spot (Uranus's four, our Moon, Enceladus); the rest are 18 to 157 degrees out (`positions_check.json`).

## Future scope

Ideas for making the scene more realistic, roughly in order. Times are rough estimates.

1. **Real positions (mostly done).** Done: the planets where they really are when the page loads, the moons on orbits in their real planes, and the background stars and deep-sky objects turned by 23.4 degrees so the Solar System's plane is the ecliptic (planets line up with the zodiac, and Earth's tilted axis points at Polaris); `node frontend/scripts/check-positions.mjs` compares them with JPL Horizons. Not done: placing the moons exactly along their orbits (re-fitting their elements to Horizons) and oval (elliptical) orbit lines in the "True distances" view.
2. **Sharper planet maps.** Planets use 1024-pixel maps while the moons use 2048; Solar System Scope also offers larger versions under the same licence.
3. **Earth details.** A cloud layer, city lights on the night side, sunlight glinting off the oceans and a thin blue glow at the edge; coloured haze glows for Venus, Mars and Titan.
4. **Milky Way background.** An all-sky panorama (for example ESA's Gaia map) lined up with the real sky.
5. **Surface relief** for the Moon, Mercury and Mars, so craters cast shading near the day/night line.
6. **Shadows and glow.** Saturn's rings shadowing the planet, moons casting shadows on Jupiter, and a bloom effect so the Sun dazzles.
7. **Real nebula shapes** for the Crab, Ring and Orion nebulae (about 1-1.5 hours): place their 3D particles on published 3D shapes instead of a random depth.
8. **Smaller options.** Show Uranus's rings at their true width when zoomed in close; give very slow spinners (Venus, Mercury) a minimum display speed; an enhanced infrared map of Uranus that shows its bands and storms.

## Licence

The code in this repository is released under the [MIT licence](LICENSE). The images, texts and star catalogue it uses keep their own free licences, listed in [ml/data/SOURCES.md](ml/data/SOURCES.md) and in the section above.
