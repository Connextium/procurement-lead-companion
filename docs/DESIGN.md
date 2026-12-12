# Work Companion visual direction

The public page uses a compact layout with Overview, How it works and Plans as continuous sections. The left pane stays available as scroll-aware section navigation; the existing public hash links still open the corresponding section. The hero uses an open SVG curve across the full content width, inspired by the white curved text treatment at https://luxurious-quail-621408.framer.app/#hero. The curve enters from the right-middle of the hero, sweeps upward and left, and exits near the Work Companion / Overview breadcrumb, with clearance around the heading. Procurement wording follows that rising path; its pause control preserves the current position, and the animation stops under the visitor's reduced-motion preference. The hero contains no raster illustration or artwork card. The landing demo refers to a general commercial proposal.

The boundaries between Overview, How it works and Plans use 72px of padding on each side on desktop and 48–52px on mobile. The larger gaps separate the three sections while retaining compact typography and workflow cards.

## Palette

The parent site, https://procurement-lead.ca/, was inspected on 2026-12-12. Its CSS includes muted green `#577468`, burnt orange `#BD482E`, paper `#F4F2EB` and ink `#242B22`. Work Companion takes the green and ink as family references and uses lighter, cooler app surfaces.

| Token          | Value     | Use                                                                |
| -------------- | --------- | ------------------------------------------------------------------ |
| Accent         | `#365B4B` | Primary actions and active navigation                              |
| Brand green    | `#577468` | Secondary headings and graphic details                             |
| Highlight      | `#BD482E` | Small labels, curve separators and select icons throughout the app |
| Highlight tint | `#F9EEE9` | Quiet warm hover emphasis                                          |
| Sage           | `#E8EEE9` | Quiet emphasis and selected states                                 |
| Background     | `#F6F7F4` | Page canvas                                                        |
| Panel          | `#FFFFFF` | Cards and working surfaces                                         |
| Ink            | `#242B22` | Primary text                                                       |
| Muted          | `#657168` | Secondary text                                                     |
| Border         | `#DCE3DC` | Subtle separation                                                  |

Body text is generally 14px, with smaller metadata and tighter spacing as requested. Interactive controls retain usable hit areas. Colour tokens live in src/marketing.css.

Burnt-orange details continue through sign-in, workplace selection and signed-in Buyer and Supplier views. They appear in page eyebrow labels, active navigation icons, suggestion icons, organization initials, Advisor, agent and document symbols. Small icon surfaces use the warm highlight tint. Evergreen remains the action colour; status badges retain their existing semantic colours.

## Abstract artwork

Generated with the built-in image-generation tool. The final application assets are WebP-encoded versions of the generated images; the artwork itself was not retouched. They are illustrative, with no actual procurement figures or document content.

| Asset                                | Placement             | Meaning                                          |
| ------------------------------------ | --------------------- | ------------------------------------------------ |
| src/assets/brief-abstract.webp       | Bring the brief block | Requirements gathering and alignment             |
| src/assets/terms-light-abstract.webp | Terms block only      | Light translucent arcs suggest positions meeting |
| src/assets/decision-abstract.webp    | Review block          | Evidence resolving into a considered decision    |

### Generation prompts

**brief**

Use case: stylized-concept. Asset type: abstract editorial illustration inside a compact minimalist procurement web app card. Create one refined landscape 3D still life, approximately 3:2 ratio. Subject: three very thin offset translucent paper-like planes and a folded matte ceramic sheet, with a precise fine graphite line threading through them and a few small spaced silver nodes, suggesting gathering a sourcing brief and aligning requirements. Center the sculpture, with generous clear margins for cropping into a wide card. Background seamless soft cool white #f6f6f5, no horizon. Materials frosted glass, matte porcelain, subtle silver; tiny muted sage accents. Soft diffused studio lighting, restrained shadows, delicate dimensionality, calm understated luxury, visually simple. No text, no labels, no icons, no logos, no UI, no frame, no black backdrop.

**terms-light**

Use case: stylized-concept. Asset type: a light abstract editorial illustration for the 'Work through the terms' block in a minimalist procurement web application. Create one landscape 3:2 image. Two very thin translucent ivory and pale sage glass arcs gently approach and overlap, with a single delicate warm terracotta filament passing between them, suggesting commercial positions coming into alignment. Airy, almost weightless, soft frosted glass and paper-like porcelain, predominantly white and very pale sage, soft high-key studio lighting with barely visible shadows. Seamless light cool off-white background #F6F7F4. Restrained elegant composition, central subject and generous negative space for a shallow card crop. No dark metal, no graphite bands, no thick ribbons, no dense structures, no text, letters, symbols, logos, UI, frame or human figures.

**decision**

Use case: stylized-concept. Asset type: abstract editorial illustration inside a compact minimalist procurement work companion card. Create one refined landscape 3D still life, approximately 3:2 ratio. Subject: several fine graphite paths approach a single narrow opening between two gently folded frosted glass planes, resolving into one clean muted sage line and a small polished silver sphere beyond the opening, suggesting evidence coming into focus for a considered decision. Arrange it as an airy balanced sculpture, centered with generous empty margins so it can crop into a wide shallow card. Background seamless soft cool white #f6f6f5, no horizon. Materials translucent glass, matte porcelain and subtle brushed silver; almost monochrome with a tiny muted sage accent. Diffused studio light, soft dimensional shadows, original understated editorial aesthetic. No text, labels, numbers, symbols, logos, icons, UI, frame or black backdrop.
