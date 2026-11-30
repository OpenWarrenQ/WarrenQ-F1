# Images that travel with the deliverable

Read when a page includes images, SVG assets, CSS backgrounds or an existing broken image. A file opening on the author's machine is not evidence that its recipient has the same resources. Preserve image meaning, captions, alt text and supplied attribution. The entrypoint's provenance instructions remain authoritative.

## Select the delivery contract

- Single HTML file (default for a file handed to the user): embed actual PNG/JPEG/WebP/GIF/etc. bytes as an image data URI with the correct MIME type. Self-contained inline SVG is also suitable. Required CSS/JS is inline as well. No loose image files, absolute OS paths, file URLs, relative/root-relative assets, localhost service or saved blob URL. Apply this to every picture/srcset candidate, lazy-image source, CSS background/mask, SVG image/use reference, poster and image icon that the page needs.
- Resource bundle (when intended): deliver the HTML and all dependent assets together, normally as a ZIP, with relative links under the entry HTML directory. Preserve the directory structure and provide the entry file. Sending just the HTML from that bundle is insufficient. This small checker assumes an entry at the bundle root; nested entry pages/shared parent assets can use the owning project's package checks instead of changing valid project paths to fit it.
- Website or existing application: retain its asset imports, public paths and build/deployment conventions. A stable hosted URL is suitable when online delivery is intended; access control, expiring/signed links and hotlink protection can still prevent recipient access. Do not call this offline delivery or silently publish/upload local images to obtain URLs. Use a data URI or a complete bundle if the preview environment forbids one of these forms, and state the actual delivery form.

## Embed actual bytes

When a builder is already in use, embed images there. Otherwise use one small file operation with the available filesystem tool; no new image pipeline, screenshot pass or per-image script. Resolve the source from its actual location (or the original document's asset base), not from an arbitrary shell working directory. Keep binary/base64 out of conversation output.

Example inside an existing Node builder, for a confirmed PNG source:

```js
import { readFileSync } from 'node:fs';
const imageURI = 'data:image/png;base64,' + readFileSync(imagePath).toString('base64');
// Insert imageURI as the img src or a CSS url; preserve alt/caption/source text.
```

Use the file's actual format/MIME; do not label every image as PNG or make up encoded data. Prefer one appropriate embedded source when responsive copies are unnecessary; retaining srcset means embedding every candidate, including fallbacks. Inline SVG can itself reference images, fonts, filters or stylesheets: make those self-contained too. A data URI wrapping an SVG with external assets does not resolve those dependencies. Do not rasterize interactive charts to satisfy image packaging; continue using the existing chart engine.

If a source file is missing or unreadable, use the already supplied equivalent if it is the same content; otherwise report the missing input. Do not strip required images, invent replacements or pass off alt text as a repaired image. Large images increase HTML size: choose a suitable existing rendition and avoid duplicate payloads. If an image-heavy deliverable needs a bundle, state that tradeoff instead of silently leaving local paths.

## Check in the existing pass

The fixed validator defaults to single-file delivery and checks literal resource references in image attributes, picture/srcset, common lazy-image attributes, SVG image/use, poster/icon/preload images, inline styles and style blocks (including url and image-set). It also flags linked stylesheets for single-file delivery because their backgrounds are not embedded. CSS resource URLs such as font files follow the same delivery contract.

Intended bundles/websites use `--delivery bundle` / `--delivery web`. The chart packer accepts the same optional flag. Embed images while writing the HTML, then run the existing chart packer if used and the fixed validator; do not create another checklist or browser loop. No new dependencies are required.

Static success does not decode image bytes, prove bundle completeness or check recipient network permissions. It cannot comprehensively resolve URLs constructed by JS, URLs inside an encoded SVG/stylesheet, escaped CSS function names or application-specific asset loaders. Account for these in the existing authoring pass and report material gaps. Browser/relocation verification belongs to a concrete rendering defect or reusable-template maintenance, not routine generation.
