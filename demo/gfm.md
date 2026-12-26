# Streaming a real answer

Here is the short version: the **reveal** should feel _steady_, links like [Words](https://diffs.com/words) should never flash their raw syntax, and `inline code` should sit on the baseline. ~~Old behaviour~~ is gone.

## What the numbers say

Inline math such as $e^{i\pi} + 1 = 0$ and $\sigma^2 = \frac{1}{n}\sum_{i=1}^{n}(x_i - \mu)^2$ sits in a sentence, while the display form stands on its own:

$$
\int_{-\infty}^{\infty} e^{-x^2}\,dx = \sqrt{\pi}
\qquad
\begin{pmatrix} a & b \\ c & d \end{pmatrix}^{-1}
= \frac{1}{ad - bc}\begin{pmatrix} d & -b \\ -c & a \end{pmatrix}
$$

Text goes on after the formula, and costs like $5 and $10 stay text.

$$
\begin{aligned}
\nabla \cdot \mathbf{E} &= \frac{\rho}{\varepsilon_0} \\
\nabla \times \mathbf{B} &= \mu_0 \mathbf{J} + \mu_0 \varepsilon_0 \frac{\partial \mathbf{E}}{\partial t}
\end{aligned}
$$

### A checklist

- [x] Heal unfinished **bold** and `code`
- [ ] Keep the caret at the end
  - nested item with a longer line that wraps when the column is narrow enough to need it
- [ ] Never shift what is already read

1. First, buffer the network.
2. Then reveal it.
   1. One arrival at a time.
   2. Without cutting an emoji 👩‍👩‍👧‍👦 in half.

| Setting    | Default | What it does             |
| :--------- | ------: | :----------------------- |
| `animated` |     off | Fades in each arrival    |
| `caret`    |    none | Marks where text arrives |
| `math`     |      on | Renders $\TeX$ as SVG    |

> A quote, with a second line
> and **emphasis** in it.

```tsx
export function Answer({ markdown }: { markdown: string }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="typeset typeset-docs">
      <Streamup streaming animated>
        {markdown}
      </Streamup>
    </div>
  )
}
```

```mermaid
flowchart LR
  A[Model] -->|tokens| B(Buffer)
  B --> C{Deep?}
  C -->|yes| D[Catch up]
  C -->|no| E[Steady pace]
  D --> F[Screen]
  E --> F
```

```mermaid
sequenceDiagram
  participant U as User
  participant A as App
  participant C as Core
  U->>A: Ask a question
  A->>C: Subscribe
  C-->>A: Text deltas
  A-->>U: Steady reveal
```

中文段落也要好看：**重要。**请阅读说明，行内公式 $x^2 + y^2 = r^2$ 与文字对齐。

---

That is the whole tour.

LaTeX's own delimiters: \( x^2 \) in a line, and on their own:

\[
x = \frac{1}{2}
\]

It costs $5, or $20/month for a team, and $PATH is no formula.
A list right after its paragraph:

- one
- two

A number right after its paragraph:

1. one
2. two
