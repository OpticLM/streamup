# @opticlm/streamup

A headless React streaming markdown renderer. Pass it a Markdown string — change that string as often as you like — and it renders the HTML. No wrappers, no overrides to maintain: the output is plain semantic HTML you can style with [shadcn/typeset](https://ui.shadcn.com/docs/typeset).

Markdown is parsed by [Words](https://diffs.com/words), Pierre's streaming Markdown renderer written in WebAssembly.

## Install

```sh
pnpm add @opticlm/streamup react react-dom
```

## Usage

Pass `@pierre/words/html` (or any equivalent implementation when WebAssembly is unavailable) via the `words` prop:

```tsx
import * as words from '@pierre/words/html'
import { Streamup } from '@opticlm/streamup'

// Static
<Streamup words={words}>{'# Hello **world**'}</Streamup>

// Streaming: heal incomplete markdown and reveal it with an adaptive typewriter
<Streamup words={words} streaming>
  {'**bold text without a closing'}
</Streamup>
```

Wrap it in a styled container and the inner HTML is plain semantic elements:

```tsx
;<div className="typeset typeset-docs">
  <Streamup words={words} streaming>
    {markdown}
  </Streamup>
</div>
```

### HAST without React

To consume the HAST directly (with no dependency on React), import `createHastRenderer` from `@opticlm/streamup/hast` (also re-exported from `@opticlm/streamup`):

```ts
import * as words from '@pierre/words/html'
import { createHastRenderer } from '@opticlm/streamup/hast'

const renderer = createHastRenderer(words)
const { blocks, blockRevisions, footnotes, footnoteRevisions, cells, bound } =
  renderer.render(markdown, {
    incomplete: true,
  })
renderer.dispose()
```

`@opticlm/streamup/hast` also exports everything a non-React host (such as `quickjs-ng` + native UI) needs without pulling in React or `quickjs-emscripten`:

- `serializeHast(hast)` to convert `footnotes` / `footnoteRevisions` `Map`s and block revisions into JSON-safe plain objects;
- protocol tag constants (`BOUND_TAG`, `EACH_TAG`, `LIVE_CELL_TAG`, `VALUE_TAG`, `FORMULA_TAG`, `TASK_CHECKBOX_TAG`, `CODE_BLOCK_TAG`, `FOOTNOTE_REF_TAG`) and `tagsIn`;
- Live UI binding helpers (`directives`, `parseEach`, `itemsOf`, `readOf`, `statementsOf`, `propOf`, `rootScope`, `eventData`, `loads`) and `Program` / `CreateProgram` types;
- portable VM prelude helpers (`createProgramPrelude`, `watchExpression`, `unwatchExpression`, `invokeHandler`, `formatInLocale`, `PROGRAM_HOST_GLOBAL`, `SIGNALS_MODULE`, `SIGNALS_SYSTEM_MODULE`);
- timer-free pacing state machine (`createPacer`, `DEFAULT_PACING`, `resolvePacing`, `pastFormula`, `pastHidden`).

## Adaptive typewriter pacing

When `streaming` is on, `Streamup` reveals the document with an adaptive "typewriter" instead of dumping each network chunk as it arrives. Incoming text goes into a buffer decoupled from the UI; a scheduled consumer drains it every `tickMs` (default 33 ms ≈ 30 fps), so the visual output rate stays relatively constant regardless of how bursty or stalled the network is.

The drain rate adapts to the buffer depth (measured in code points):

| Buffer       | Rate                      | Default                       | Why                                                                            |
| ------------ | ------------------------- | ----------------------------- | ------------------------------------------------------------------------------ |
| `< low`      | `slowCps`                 | below 5: 30 cps (≈ 1 cp/tick) | Network stalled — slow down to stretch the remaining tokens and mask the pause |
| `low`…`high` | `normCps`                 | 5 to 25: 60 cps               | Steady typewriter cadence                                                      |
| `≥ high`     | `fastCps * buffer / high` | from 25: 60 cps and up        | Keep up with the network                                                       |

Above `high` the rate follows the buffer (`scaleFast`, on by default), so the text stays the same `high / fastCps` seconds behind the network, about 0.4, whatever its speed. `fastCps` equals `normCps` on purpose: a step between them is one the buffer swings around, and a slow model's text would alternate between two speeds. Fractional cp/tick rates are realized with a credit accumulator, and emission advances by code point so an emoji is never split across frames. A formula is one step of the reveal, however long its TeX.

When `streaming` flips to `false`, what is still in the buffer is revealed within 0.4 seconds, so an answer never ends with a jump. Pass `pacing={false}` (or `tickMs <= 0`) to disable pacing entirely and render every change synchronously. Tune the bucket with an object:

```tsx
;<Streamup streaming pacing={{ tickMs: 16, normCps: 120, fastCps: 120 }}>
  {markdown}
</Streamup>
```

Internally Words' HTML renderer renders the revealed text, keeping completed blocks and reparsing only the unfinished end. Streamup splits that HTML into its top-level blocks (paragraphs, code, lists, …) and caches the React element of each, so per-tick cost stays flat as the buffer grows. Once a footnote or link reference definition appears, Words renders the whole document on every tick; unchanged blocks still come from the cache.

### Unfinished syntax

A stream never shows a reader syntax it will take back. Words completes what it can: `**bo` is bold already, and a link reads as its text. Streamup holds back the rest until the stream has said what it is: `**` before the text it opens, the `-` that would make a heading of the line above it, and a line of pipes that may be a table.

Text grows by the character. What is laid out as one piece grows by the line: a table row and each line of a display formula show once they are complete, and an inline formula once it closes. `$5` and `$PATH` are soon seen to be no formula.

While streaming, a code fence that hasn't closed yet renders as `<pre data-markdown-incomplete>`, and a link still waiting for its URL as `<a data-markdown-incomplete>`, in case you want to style them.

## Streaming effects

Fade in new text and show a caret where it arrives, as [Words](https://diffs.com/words) does. Both are off by default and come with a small stylesheet:

```tsx
import '@opticlm/streamup/styles.css'

;<div className="typeset typeset-chat">
  <Streamup streaming animated caret="block">
    {markdown}
  </Streamup>
</div>
```

- `animated` wraps each arrival of text in `<span data-markdown="token">`, which fades in over 180 ms. A formula fades in as one piece, and code blocks don't fade.
- `caret` (`'block'` or `'circle'`) adds a zero-width `<span data-markdown="caret" aria-hidden="true">` at the end of the text: inside the deepest last block, or at the end of the last line of a streaming code block. Its glyph is CSS content, so copied text never includes it.
- Both exist only while more text is coming. Once the stream ends and pacing has revealed all of it, Streamup renders the plain HTML again, exactly as without them.

With pacing on, each tick's few characters fade in turn, a soft trail behind the newest text; with `pacing={false}`, each chunk you pass fades as a whole. `prefers-reduced-motion: reduce` turns both animations off, and `--streamup-fade-duration` changes the fade:

```css
.typeset {
  --streamup-fade-duration: 300ms;
}
```

## Code blocks

Inline code is native `<code>`. Every fenced code block renders through `components['code-block']`, which receives the block in the shape Words hands its own code plugins (`CodeOptions`):

| Prop           | Type      | Description                                                                                                   |
| -------------- | --------- | ------------------------------------------------------------------------------------------------------------- |
| `code`         | `string`  | The block's lines, each ending with LF. While the fence streams, its last line has no LF until it is complete |
| `language`     | `string`  | The first word of the info string, or `'text'`                                                                |
| `meta`         | `string`  | The rest of the info string after the language, trimmed                                                       |
| `isIncomplete` | `boolean` | The fence is still open and more text is coming                                                               |

The default is `CodeBlock`: native `<pre><code class="language-…">`, which is what shadcn/typeset styles, marked `<pre data-markdown-incomplete>` while the fence streams.

### Syntax highlighting

`CodeBlock` takes a Words code highlighter. To highlight with [`@pierre/highlights`](https://www.npmjs.com/package/@pierre/highlights), install it and use Words' `createHighlightsPlugin`:

```sh
pnpm add @pierre/highlights
```

```tsx
import { CodeBlock, type CodeBlockProps, Streamup } from '@opticlm/streamup'
import pierreLight from '@pierre/highlights/themes/pierre-light'
import { createHighlightsPlugin } from '@pierre/words/highlights'

// Create both once, outside the render.
const highlighter = createHighlightsPlugin({ theme: pierreLight })
const components = {
  'code-block': (props: CodeBlockProps) => (
    <CodeBlock {...props} highlighter={highlighter} />
  ),
}

<Streamup streaming components={components}>
  {markdown}
</Streamup>
```

Each token becomes a `<span>` colored by the theme, and a language the highlighter does not know stays plain text. The theme's background is not applied, so pick a theme that suits your code background.

### Your own component

Map `code-block` to any component, and delegate to `CodeBlock` for the parts you don't change:

```tsx
const components = {
  'code-block': (props: CodeBlockProps) => (
    <figure>
      <figcaption>
        {props.language} <CopyButton text={props.code} />
      </figcaption>
      <CodeBlock {...props} highlighter={highlighter} />
    </figure>
  ),
}
```

Keep `components` stable — define it outside the component, or memoize it — since the streaming block cache keys on it.

With [`caret`](#streaming-effects) on, a code block the stream ends in receives the caret as `children`. `CodeBlock` draws it at the end of the code; render `children` there too to keep it in your own component.

These props are Words' `CodeOptions`, so a renderer written for Words' `plugins.renderers` takes them as they are: call its `render(props)` from your component and set the HTML it returns.

## Math

Math needs no extra package: Words renders TeX to SVG, and `@opticlm/streamup/styles.css` sizes it to match the text around it.

```tsx
import '@opticlm/streamup/styles.css'
;<Streamup>
  {
    'Inline $e^{i\\pi} + 1 = 0$, and display:\n\n$$\n\\sum_{n=1}^\\infty \\frac{1}{n^2}\n$$'
  }
</Streamup>
```

- Inline: `$x^2$`. As in Pandoc, the opening `$` needs a non-space after it, and the closing `$` a non-space before it and no digit after it, so `$5 and $10` stays text.
- Display: `$$…$$`, a block from a line starting with `$$` to a line ending with `$$`, or a fenced ` ```math ` block.
- LaTeX's own delimiters, which many models write: `\(…\)` and `\[…\]`. Brackets escaped for Markdown, as in `\[1\]`, stay text.

Each formula is an `<svg role="img" aria-label="…TeX…">` drawn in `currentColor`, inline (`data-markdown="math"`) or as a centered block (`data-markdown="math-display"`). Glyphs come from the system math font; the layout uses the metrics of STIX Two Math, which Apple systems include, and other math fonts work with small spacing differences: load STIX Two Math as a web font for the same formulas everywhere. A formula Words cannot lay out shows as code.

Pass `math={false}` to leave dollar signs as text.

## Mermaid

A ` ```mermaid ` fence is a code block like any other, with `language` `'mermaid'`. Streamup ships two components to draw it, [Pele](#pele), which Words itself uses, and [Mermaid.js](#mermaidjs): map `code-block` to one of them for `mermaid`, and to `CodeBlock` for the rest.

### Pele

[Pele](https://pele.run) is a dependency-free renderer for Mermaid syntax that draws plain SVG. `PeleRenderer` draws through Words' own Mermaid plugin, `@pierre/words/mermaid`.

```sh
pnpm add pele
```

````tsx
import { CodeBlock, type CodeBlockProps, Streamup } from '@opticlm/streamup'
import { PeleRenderer } from '@opticlm/streamup/pele'

const components = {
  'code-block': (props: CodeBlockProps) =>
    props.language === 'mermaid' ? (
      <PeleRenderer {...props} />
    ) : (
      <CodeBlock {...props} />
    ),
}

<Streamup streaming components={components}>
  {'```mermaid\nflowchart TD\n  A --> B\n```'}
</Streamup>
````

Pele renders on the client after mount; server-rendered HTML contains a source fallback because Pele's text measurement depends on browser canvas metrics. `styles.css` centers a diagram, and scrolls one wider than its column. While the fence streams, the diagram grows with each complete line, and a line that does not parse keeps the last diagram; an open fence with no diagram yet shows nothing. Once the fence closes, source Pele cannot render (a syntax error, an unsupported diagram type, a size limit) shows as code. `@opticlm/streamup/pele` imports all of Pele, so load the component lazily if your bundle size matters. Or render directly:

```tsx
import { PeleRenderer } from '@opticlm/streamup/pele'
;<PeleRenderer code="flowchart TD; A-->B" options={{ fontSize: 14 }} />
```

`options` takes any of [Pele's render options](https://pele.run/api):

```tsx
;<PeleRenderer {...props} options={options} />
```

Memoize `options`, since a new object redraws the diagram and forgets the last one of an open fence. Each diagram gets its own `idPrefix` so several can share a page without clashing SVG ids; set `idPrefix` in `options` to choose your own.

Pele draws with CSS variables instead of a `theme` option. Set them on `.pele` or any ancestor, and they apply without re-rendering ([all variables](https://pele.run/theming)):

```css
.pele {
  --pele-font: ui-sans-serif, system-ui, sans-serif;
  --pele-accent: #5b7bd5;
}

@media (prefers-color-scheme: dark) {
  .pele {
    --pele-bg: #1b1b1b;
    --pele-fg: #e6e6e6;
    --pele-surface: #2a2a2a;
    --pele-border: #6e6e6e;
    --pele-line: #e6e6e6;
  }
}
```

Pele's `package.json` declares `engines.node >= 20`.

### Mermaid.js

```sh
pnpm add mermaid
```

```tsx
import { MermaidRenderer } from '@opticlm/streamup/mermaid'

const config = { theme: 'dark' }
const components = {
  'code-block': (props: CodeBlockProps) =>
    props.language === 'mermaid' ? (
      <MermaidRenderer {...props} config={config} />
    ) : (
      <CodeBlock {...props} />
    ),
}
```

`MermaidRenderer` shows the source until the fence closes, then draws on the client; on a Mermaid syntax error it keeps showing the source. Or render directly:

```tsx
import { MermaidRenderer } from '@opticlm/streamup/mermaid'
;<MermaidRenderer code="flowchart TD; A-->B" config={{ theme: 'dark' }} />
```

## Footnotes

By default footnotes render the GFM way: numbered references linking to a `<section data-footnotes>` at the end of the document. A reference shows as `[^label]` text until its definition arrives.

`footnotes="inline"` drops that section and renders every reference through your `footnote-ref` component, which receives the footnote's content — for a tooltip, a popover, a sidenote:

```tsx
import type { FootnoteRefProps } from '@opticlm/streamup'

const components = useMemo(
  () => ({
    'footnote-ref': ({ label, children }: FootnoteRefProps) => (
      <Popover content={children ?? 'Loading…'}>
        <sup>{label}</sup>
      </Popover>
    ),
  }),
  [],
)

<Streamup streaming footnotes="inline" components={components}>
  {markdown}
</Streamup>
```

`label` is the footnote's number once its definition has arrived, as GFM shows it, and the label as written (`note` for `[^note]`) before that. `children` is the rendered footnote content, `undefined` until its definition starts streaming in — or for good, if the document never defines the label. The content is block-level (a definition renders as `<p>…</p>`) while the reference sits inside a paragraph, so render it where blocks are allowed, such as a popover portal, rather than straight into the text. In inline mode you **must** map `footnote-ref`.

Every `[^label]` renders as a reference from the start, so no footnote syntax flashes as text: an unfinished `[^label` or definition opening at the end of the stream is held back. The definitions feed a footnote store, and each reference subscribes to its own footnote, so a footnote's content streams into its references while the rest of the document stays untouched.

## Live components

Markdown can carry an interface: components written as tags, Vue's template syntax to make them live, and a few lines of JavaScript that give them state. Words parses the tags as raw HTML with Markdown inside, and streams them like any other block. Streamup renders each through `components`. A _program_ runs the code and holds the state.

````markdown
```js live
const cookies = signal(10)
```

<card title="Bake sale">
  **${{ cookies() * 2 }}** raised.
  <button @click="cookies(cookies() + 1)">Sell a cookie</button>
</card>
````

```tsx
import { Streamup, type Tags } from '@opticlm/streamup'
import { createProgram } from '@opticlm/streamup/quickjs'

const tags: Tags = {
  card: ['title'],
  button: ['variant', 'v-on:click'],
}
const components = { card: Card, button: Button }

<Streamup streaming tags={tags} components={components} program={createProgram}>
  {markdown}
</Streamup>
```

### Tags

`tags` names the tags the Markdown may use, with the attributes each takes. Map each one to its component in `components`. A component gets its attributes as props (`TagProps`), as strings: `<slider min="0">` passes `min="0"`. A tag may share its name with an HTML element, such as `button`, and its component gets the same. A tag with no component is the element itself, which is how a document may draw with `svg` or fill a `table`. The component of `svg` or `input` is for the ones the document writes: a formula and a task list's checkbox, which Words draws with the same elements, stay as they are. Raw HTML you do not declare is dropped, as before.

Models write tags the way they write HTML, which CommonMark does not always read as they mean. So before Words reads the document, Streamup lays out the tags you declare:

- A line of nothing but tags stands apart, so what is inside a tag is Markdown with or without blank lines around it.
- What is inside a tag loses the indentation it has for being inside, which Markdown would read as a code block.
- A tag may span lines, and hold `|` in a table cell. `svg` and `table` hold HTML, not Markdown.
- A paragraph of nothing but tags is only its tags, as in MDX: a row holds its buttons, not a paragraph of them.

Code blocks and code spans are left as they are. A tag the stream is still writing is held back.

Keep `tags` stable, since the parser is configured with it.

A host may need to know what a document shows before it is rendered, such as to leave out what the document already shows. `tagsIn(markdown, name)` lists the tags of a name, each by its attributes as they are written, and passes over those in code:

```ts
import { tagsIn } from '@opticlm/streamup'

tagsIn('See <view of="a.ts"/>, not `<view of="b.ts"/>`.', 'view') // [{ of: 'a.ts' }]
```

### Template syntax

With a `program`, the document binds to the program's state as a Vue template does:

| Syntax                          | Means                                                                                                                                                           |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `{{ expression }}`              | In text, the expression's value.                                                                                                                                |
| `:name="expression"`            | Prop `name` is the expression's value, and follows it as it changes.                                                                                            |
| `v-model="signal"`              | Prop `value` is the signal's value, and `onValueChange(value)` sets the signal.                                                                                 |
| `@event="statements"`           | `onEvent` runs the statements, with `$event` set to what the component reported. Or it calls the function given, by name or in place. `v-on:event` is the same. |
| `v-if="expression"`             | The element is rendered while the expression is truthy.                                                                                                         |
| `v-for="(item, index) in list"` | The element is rendered for each item, which every expression inside it can name. `list` is an array, an object's values, or a number to count to.              |

Where a value is wanted, a signal stands for its own: `{{ total }}` is `{{ total() }}`.

Any declared attribute can be bound with `:`. Events and `v-model` are what a component does, so list them among its attributes (`'v-on:click'`, `'v-model'`). Attribute names are lowercase, so name events with one word: `@click` calls `onClick`.

`{{ }}` means something only in a document with a cell. Elsewhere it is text, as in an answer about Vue or GitHub Actions. To show values your own way, such as in the user's number format, give `components` a `'live-value'`.

A cell shows nothing, and can take seconds to stream. `components['live-cell']` stands in its place while it is being written, for a status such as "Working…".

What crosses into the program is data: a component's callback reports a string, a number, an array or a plain object as `$event`, and an event object as `undefined`. What comes back is the JSON of each value. An element of HTML's own never gets a computed value with a `url(…)` in it, since loading one would carry data out.

### Cells

A ` ```js live ` fence is a _cell_ of the program. It does not show. Cells run once each, in document order, in one shared scope, as each fence closes. A later cell sees what an earlier one declared. An element appears once the program has its values. An expression that reads a name no cell has declared yet reads `undefined`, and updates once that cell runs. So write each cell before the elements that use it, and controls work while the rest of the answer streams in. [Pacing](#adaptive-typewriter-pacing) spends no time on a cell, or on a tag: it types only what shows.

State lives in the program, not in the components, so a control keeps its value while the text around it streams and re-renders. If a cell that already ran changes, the program starts over.

### QuickJS

`createProgram` from `@opticlm/streamup/quickjs` runs the code in [QuickJS](https://github.com/justjake/quickjs-emscripten), a JavaScript engine compiled to WebAssembly. It is a world of its own: the code reaches nothing of the page or the network. It has the language, plus the reactive core of [alien-signals](https://github.com/stackblitz/alien-signals):

- `signal(initial)` makes a signal. Call it to read: `count()`. Call it with a value to write: `count(count() + 1)`.
- `computed(() => …)` derives a value from signals, and recomputes only when they change.

`toLocaleString`, `Intl.NumberFormat` and `Intl.DateTimeFormat`, which QuickJS leaves out, are written by the page's `Intl`.

Each bound expression is an effect, so a change updates exactly the props that read it. There is no virtual DOM in the program and no component tree to reconcile: the document's structure is the Markdown, and only bound values change.

```sh
pnpm add quickjs-emscripten-core @jitl/quickjs-singlefile-browser-release-sync
```

```tsx
import { createProgram } from '@opticlm/streamup/quickjs'

const program = () =>
  createProgram({
    // Globals the code may call, only while it handles the user's event.
    actions: { send: (text) => sendMessage(String(text)) },
    locale: 'de-DE', // of numbers and dates; default the page's
    onError: (message) => report(message), // a cell or a handler failed; default `console.warn`
    timeout: 200, // ms one run of its code may take; default 200
    memory: 32 * 1024 * 1024, // bytes; default 32 MiB
  })

<Streamup tags={tags} components={components} program={program}>
  {markdown}
</Streamup>
```

`actions` are how a program acts outside itself. It can call one only while it runs an event's or `v-model`'s handler, that is, in response to the user. Code that runs by itself, in a cell, cannot. Each action takes one value, which arrives as data.

Code that runs past `timeout` is stopped, and so is code that runs past `memory`. The program goes on: only that run fails. A model's code does fail now and then, and its interface may then be dead, so tell the user of it with `onError`.

Streamup calls `program` once a document has a cell or binds something, and only then, so a document without them never loads QuickJS. The engine is about 800 kB of JavaScript with its WebAssembly inlined, so load `@opticlm/streamup/quickjs` lazily if bundle size matters:

```tsx
const program = () =>
  import('@opticlm/streamup/quickjs').then((m) => m.createProgram())
```

WebAssembly needs `'wasm-unsafe-eval'` in a page's `script-src`, if it sets a Content Security Policy.

### Your own program

A program is anything that implements `Program`: `run(cells)`, `watch(expression, onValue)`, `handle(statements, event)` and `dispose()`. Values cross it only as data, so it can run code wherever you like.

## Props

| Prop         | Type                      | Default     | Description                                                                                                                                                                                                   |
| ------------ | ------------------------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `words`      | `Words`                   | —           | Required `@pierre/words/html` implementation (`import * as words from '@pierre/words/html'`, or an equivalent when WebAssembly is unavailable)                                                                |
| `children`   | `string`                  | `''`        | Markdown content                                                                                                                                                                                              |
| `streaming`  | `boolean`                 | `false`     | Heal incomplete markdown and enable adaptive typewriter pacing (unless `pacing={false}`)                                                                                                                      |
| `pacing`     | `PacingConfig \| boolean` | `undefined` | Adaptive typewriter pacing. `false` (or `tickMs <= 0`) disables it; `undefined` follows `streaming`; an object tunes the leaky bucket (`tickMs`, `low`, `high`, `slowCps`, `normCps`, `fastCps`, `scaleFast`) |
| `components` | `StreamupComponents`      | —           | Map tag names to React components, including Streamup's own [`code-block`](#code-blocks) and [`footnote-ref`](#footnotes)                                                                                     |
| `math`       | `boolean`                 | `true`      | Render [math](#math) as SVG                                                                                                                                                                                   |
| `footnotes`  | `'section' \| 'inline'`   | `'section'` | Render footnotes as a trailing GFM section, or [inline](#footnotes) through `components['footnote-ref']`                                                                                                      |
| `animated`   | `boolean`                 | `false`     | While streaming, fade in each arrival of text ([streaming effects](#streaming-effects))                                                                                                                       |
| `caret`      | `'block' \| 'circle'`     | —           | While streaming, show a caret where text arrives ([streaming effects](#streaming-effects))                                                                                                                    |
| `tags`       | `Tags`                    | —           | Tags the Markdown may use as raw HTML, with their attributes ([live components](#tags))                                                                                                                       |
| `program`    | `() => Promise<Program>`  | —           | Makes the document's program, which runs its cells and binds its template syntax ([live components](#live-components))                                                                                        |

## Customizing the output

`components` is the one way to change what Streamup renders. Map any tag Words emits, or one you declare in [`tags`](#tags), to a React component, or one of Streamup's own elements: `code-block` for [fenced code](#code-blocks), `footnote-ref` for [inline footnotes](#footnotes), and `task-checkbox` for the box of a task, which gets an `input`'s props (`checked`). A task list has GitHub's classes, `contains-task-list` and `task-list-item`, which shadcn/typeset styles. Native tags also receive the element's hast `node`. As in Words' own React component, Markdown goes straight to HTML, so there are no remark or rehype plugins.

## What's parsed by default

CommonMark and GFM (tables, task lists, strikethrough, autolinks, footnotes), math, and correct emphasis/strikethrough/autolinks for CJK text.

Raw HTML is not rendered, except the [tags](#tags) you declare: other tags are dropped and their text stays, so `H<sub>2</sub>O` reads `H2O` and `<kbd>Ctrl</kbd>` reads `Ctrl`. Links and images keep only `http`, `https` and relative URLs (links also `mailto`, `tel`, `xmpp`, `irc`, `ircs`).

## Responsive tables

Streamup emits plain `<table>`, which [shadcn/typeset](https://ui.shadcn.com/docs/typeset) styles as a real table that wraps to fit. To scroll a wide table horizontally instead, typeset wants it wrapped in a `typeset-scroll` container. Override `table` to add it:

```tsx
const components = {
  table: ({ node, ...props }) => (
    <div className="typeset-scroll">
      <table {...props} />
    </div>
  ),
}
```

`node` is the hast element; leave it out of the props you spread onto `<table>`.

## License

MIT
