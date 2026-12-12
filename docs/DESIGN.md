# Work Companion visual direction

The public page uses a compact layout with Overview, How it works and Plans as continuous sections. The left pane stays available as scroll-aware section navigation; the existing public hash links still open the corresponding section. The overview ribbon carries sourcing and decision vocabulary, has a pause control and stops under the visitor's reduced-motion preference.

## Palette

The parent site, https://procurement-lead.ca/, was inspected on 2026-12-12. Its CSS includes muted green `#577468`, burnt orange `#BD482E`, paper `#F4F2EB` and ink `#242B22`. Work Companion takes the green and ink as family references and uses lighter, cooler app surfaces.

| Token       | Value     | Use                                    |
| ----------- | --------- | -------------------------------------- |
| Accent      | `#365B4B` | Primary actions and active navigation  |
| Brand green | `#577468` | Secondary headings and graphic details |
| Sage        | `#E8EEE9` | Quiet emphasis and selected states     |
| Background  | `#F6F7F4` | Page canvas                            |
| Panel       | `#FFFFFF` | Cards and working surfaces             |
| Ink         | `#242B22` | Primary text                           |
| Muted       | `#657168` | Secondary text                         |
| Border      | `#DCE3DC` | Subtle separation                      |

Body text is generally 14px, with smaller metadata and tighter spacing as requested. Interactive controls retain usable hit areas. Colour tokens live in src/marketing.css.

## Abstract artwork

Generated with the built-in image-generation tool. The final application assets are WebP-encoded versions of the generated images; the artwork itself was not retouched. They are illustrative, with no actual procurement figures or document content.

| Asset                             | Placement                | Meaning                                       |
| --------------------------------- | ------------------------ | --------------------------------------------- |
| src/assets/brief-abstract.webp    | Bring the brief block    | Requirements gathering and alignment          |
| src/assets/terms-abstract.webp    | Overview and terms block | Buyer and supplier positions meeting          |
| src/assets/decision-abstract.webp | Review block             | Evidence resolving into a considered decision |

### Generation prompts

**brief**

Use case: stylized-concept. Asset type: abstract editorial illustration inside a compact minimalist procurement web app card. Create one refined landscape 3D still life, approximately 3:2 ratio. Subject: three very thin offset translucent paper-like planes and a folded matte ceramic sheet, with a precise fine graphite line threading through them and a few small spaced silver nodes, suggesting gathering a sourcing brief and aligning requirements. Center the sculpture, with generous clear margins for cropping into a wide card. Background seamless soft cool white #f6f6f5, no horizon. Materials frosted glass, matte porcelain, subtle silver; tiny muted sage accents. Soft diffused studio lighting, restrained shadows, delicate dimensionality, calm understated luxury, visually simple. No text, no labels, no icons, no logos, no UI, no frame, no black backdrop.

**terms**

Use case: stylized-concept. Asset type: abstract editorial illustration for a minimalist procurement work companion overview and a small card. Create one refined landscape 3D still life, approximately 3:2 ratio. Subject: two elegant broad thin satin ribbons, one muted graphite-silver and one pale sage, following smooth opposing curves and gently interweaving at the center into a balanced open loop; a fine silver strand continues across both, suggesting buyer and supplier positions converging through negotiation. Keep the ribbons sparse, airy and sculptural, with generous empty margins and a clear central composition. Background seamless soft cool white #f6f6f5, no horizon. Materials matte brushed metal and soft porcelain-like satin, sophisticated subtle texture, soft studio illumination and restrained shadows. Original quiet editorial aesthetic, no busy decoration. No text, letters, symbols, logos, icons, UI, frame, human figures or black backdrop.

**decision**

Use case: stylized-concept. Asset type: abstract editorial illustration inside a compact minimalist procurement work companion card. Create one refined landscape 3D still life, approximately 3:2 ratio. Subject: several fine graphite paths approach a single narrow opening between two gently folded frosted glass planes, resolving into one clean muted sage line and a small polished silver sphere beyond the opening, suggesting evidence coming into focus for a considered decision. Arrange it as an airy balanced sculpture, centered with generous empty margins so it can crop into a wide shallow card. Background seamless soft cool white #f6f6f5, no horizon. Materials translucent glass, matte porcelain and subtle brushed silver; almost monochrome with a tiny muted sage accent. Diffused studio light, soft dimensional shadows, original understated editorial aesthetic. No text, labels, numbers, symbols, logos, icons, UI, frame or black backdrop.
