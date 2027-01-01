<div align="center">

<img src="site/static/icons/tsc_64.png" width="56" height="56" alt="The Sanskrit Channel" />

# The Sanskrit Channel

Sanskrit literature, multi-language translations, and learning tools — published at [thesanskritchannel.org](https://thesanskritchannel.org).

<p>
  <a href="https://thesanskritchannel.org/"><img src="docs/assets/btn-site.svg" height="38" alt="Visit Website" /></a>
</p>

<sub><a href="https://thesanskritchannel.org/">thesanskritchannel.org</a> &nbsp;·&nbsp; Texts in 19 Indian scripts &amp; 14 languages</sub>

</div>

## Texts & Literature

A growing library of Sanskrit literature — from the Vedas, Valmiki Ramayanam, and Bhagavad Gita to stotras and kāvyas such as Shiva Tandava Stotra, Saundarya Lahari, and Narayaneeyam. Every text can be read across **19 Indian scripts** alongside multi-language translations.

## Sanskrit Learning Tools

- [**Sanskrit Tools**](https://tools.thesanskritchannel.org/) — Unified Sanskrit dictionary, Pāṇinian grammar tools, and passage reader
- [**Krida**](https://krida.thesanskritchannel.org/) — Interactive Sanskrit word games playable across 16 Indian and ancient scripts
- [**Akshara**](https://akshara.thesanskritchannel.org/) — Guided stroke-by-stroke lessons to read and write Indian scripts
- [**Svara Darshini**](https://svara.thesanskritchannel.org/) — Real-time pitch visualizer for Vedic chanting and Indian classical music
- [**Lipi Lekhika**](https://lipilekhika.in/) — Real-time typing and transliteration between Indian scripts

---

## Technical Overview

This repository is a Bun workspace monorepo housing both the public website and the internal editorial/publishing portal.

| Path | Role |
|---|---|
| `site/` | Public website at `thesanskritchannel.org` (SvelteKit, Svelte 5, Tailwind CSS v4, Drizzle ORM, Lipi Lekhika, Vercel) |
| `app/` | Internal admin & content pipeline portal (SvelteKit, Svelte 5, tRPC, Drizzle ORM, Better Auth); see [`app/README.md`](app/README.md) |
| `redirect/` | URL redirect service |
| `data/` | Structured text and reference data |

### Internal Admin Portal (`app/`)

Powers the content workflow behind the website:

- AI-assisted translation across 14 languages (Vercel AI Gateway, OpenAI, Vercel AI SDK)
- Automated batch processing workflows via Trigger.dev
- AI image generation per shloka (DALL-E 3, GPT-Image-1)
- AI-powered Sanskrit grammar analyzer (sandhi, vibhakti, lakāra, word meanings)
- Canvas-based editor (Konva.js) for shareable shloka cards

<details>
<summary><strong>Workspace Commands</strong></summary>

Requires **Bun**.

```sh
bun install
bun run check       # Svelte/TypeScript checks across app and site
bun run lint        # oxlint across app and site
bun run format      # oxfmt across app and site
bun run test        # Vitest across app and site
bun run build       # Build both app and site
```

See [`app/README.md`](app/README.md) for admin-portal setup and environment details.

</details>
