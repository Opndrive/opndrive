---
'frontend': patch
---

Show blog pictures at their own size, not stretched to the column

- **A picture keeps the size it was made for.** Every picture in a post was
  drawn as wide as the column, whatever its size: a 232px menu screenshot filled
  652px, larger than the screen it came from and blurred past its own pixels.
  Each picture now takes the width in its width attribute (or, without one, its
  own pixel width), shrinks only to fit a narrower column, keeps its
  proportions, and still reserves its space before it loads.
- **Small pictures are centred,** and so is a figure's caption under one. The
  button that opens a picture larger is now as wide as the picture, so its focus
  ring outlines the picture rather than the whole column.
- **WordPress smileys stay in the sentence** at the size of the text, rather
  than each becoming a picture on its own line, and are not dimmed in the dark
  theme.
