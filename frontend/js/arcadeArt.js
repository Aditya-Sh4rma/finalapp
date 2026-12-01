/* Bespoke arcade artwork, copied from the approved Arcade UI mock. */
export const WHEEL_SVG = `<svg viewBox="0 0 260 272" class="arc-wheel-svg" aria-hidden="true">
            <defs>
              <!-- Smooth Brushed Metallic Gold Outer Rim (No dots/rivets) -->
              <linearGradient id="rimGold" x1="12%" y1="8%" x2="88%" y2="92%">
                <stop offset="0%" stop-color="#FDE68A" />
                <stop offset="32%" stop-color="#CA8A04" />
                <stop offset="65%" stop-color="#92400E" />
                <stop offset="100%" stop-color="#F59E0B" />
              </linearGradient>

              <!-- Glossy Royal Purple Center Hub -->
              <radialGradient id="hubPurple" cx="38%" cy="32%" r="68%">
                <stop offset="0%" stop-color="#8B5CF6" />
                <stop offset="48%" stop-color="#6D28D9" />
                <stop offset="100%" stop-color="#3B0764" />
              </radialGradient>

              <!-- Subtle Glossy Radial Overlay Over Wheel -->
              <radialGradient id="wheelSheen" cx="35%" cy="28%" r="72%">
                <stop offset="0%" stop-color="#FFFFFF" stop-opacity="0.14" />
                <stop offset="52%" stop-color="#FFFFFF" stop-opacity="0" />
                <stop offset="100%" stop-color="#000000" stop-opacity="0.22" />
              </radialGradient>

              <!-- Faceted Emerald-Teal Diamond Pointer Gradients -->
              <linearGradient id="ptrTop" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stop-color="#99F6E4" />
                <stop offset="100%" stop-color="#10B981" />
              </linearGradient>
              <linearGradient id="ptrBot" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stop-color="#10B981" />
                <stop offset="100%" stop-color="#047857" />
              </linearGradient>

              <!-- Soft Drop Shadow for Top Diamond Pointer -->
              <filter id="ptrShadow" x="-40%" y="-30%" width="180%" height="180%">
                <feDropShadow dx="0" dy="3" stdDeviation="3" flood-color="#000000" flood-opacity="0.55" />
              </filter>

              <!-- Reusable Tiny Gold Coin Motif for +50 / +100 / +200 Wedges -->
              <g id="wedgeCoin">
                <circle cx="0" cy="0" r="6.8" fill="#FACC15" stroke="#B45309" stroke-width="0.9" />
                <circle cx="0" cy="0" r="4.6" fill="#FDE047" />
                <polygon points="0,-2.8 1,-0.8 3.1,-0.6 1.5,0.8 1.9,2.9 0,1.8 -1.9,2.9 -1.5,0.8 -3.1,-0.6 -1,-0.8" fill="#CA8A04" />
              </g>

              <!-- Reusable Crisp Diamond Motif for Rarity Wedges -->
              <polygon id="wedgeDiamond" points="0,-4.4 4,0 0,4.4 -4,0" />
            </defs>

            <!-- Soft Outer Ambient Glow Behind Wheel -->
            <circle cx="130" cy="140" r="118" fill="#7C3AED" fill-opacity="0.16" />

            <!-- Smooth Metallic Gold Outer Rim -->
            <circle cx="130" cy="140" r="114" fill="url(#rimGold)" />
            <circle cx="130" cy="140" r="112.5" fill="none" stroke="#FEF3C7" stroke-opacity="0.45" stroke-width="0.9" />
            <circle cx="130" cy="140" r="106.5" fill="#1C0F36" />

            <!-- Rotating 9-Segment Wheel Rotor (Center 130, 140 | Radius 105) -->
            <g id="wheelRotor">
              <!-- 1. Royal Blue (#2B63E6) — 0° to 40° (COMMON) -->
              <path d="M130 140 L130.00 35.00 A105 105 0 0 1 197.49 59.57 Z" fill="#2B63E6" stroke="#FDE68A" stroke-opacity="0.72" stroke-width="1.35" />
              <!-- 2. Emerald Green (#109662) — 40° to 80° (+50) -->
              <path d="M130 140 L197.49 59.57 A105 105 0 0 1 233.40 121.77 Z" fill="#109662" stroke="#FDE68A" stroke-opacity="0.72" stroke-width="1.35" />
              <!-- 3. Magenta Pink (#B8257A) — 80° to 120° (RARE) -->
              <path d="M130 140 L233.40 121.77 A105 105 0 0 1 220.93 192.50 Z" fill="#B8257A" stroke="#FDE68A" stroke-opacity="0.72" stroke-width="1.35" />
              <!-- 4. Cerulean Blue (#1983C7) — 120° to 160° (+100) -->
              <path d="M130 140 L220.93 192.50 A105 105 0 0 1 165.91 238.67 Z" fill="#1983C7" stroke="#FDE68A" stroke-opacity="0.72" stroke-width="1.35" />
              <!-- 5. Golden Amber (#BC8715) — 160° to 200° (LEGEND) -->
              <path d="M130 140 L165.91 238.67 A105 105 0 0 1 94.09 238.67 Z" fill="#BC8715" stroke="#FDE68A" stroke-opacity="0.72" stroke-width="1.35" />
              <!-- 6. Deep Indigo Violet (#5A34D4) — 200° to 240° (MYTHIC) -->
              <path d="M130 140 L94.09 238.67 A105 105 0 0 1 39.07 192.50 Z" fill="#5A34D4" stroke="#FDE68A" stroke-opacity="0.72" stroke-width="1.35" />
              <!-- 7. Emerald Green (#129A63) — 240° to 280° (+200) -->
              <path d="M130 140 L39.07 192.50 A105 105 0 0 1 26.60 121.77 Z" fill="#129A63" stroke="#FDE68A" stroke-opacity="0.72" stroke-width="1.35" />
              <!-- 8. Bright Purple (#793FD0) — 280° to 320° (ASTRAL) -->
              <path d="M130 140 L26.60 121.77 A105 105 0 0 1 62.51 59.57 Z" fill="#793FD0" stroke="#FDE68A" stroke-opacity="0.72" stroke-width="1.35" />
              <!-- 9. Crimson Rose (#C92853) — 320° to 360° (SERAPHIC) -->
              <path d="M130 140 L62.51 59.57 A105 105 0 0 1 130.00 35.00 Z" fill="#C92853" stroke="#FDE68A" stroke-opacity="0.72" stroke-width="1.35" />

              <!-- Crisp Prize Icons & Clean Labels Oriented to Each of the 9 Wedges -->
              <g font-family="Inter, sans-serif" font-weight="700" fill="#FFFFFF" text-anchor="middle">
                <!-- 1. COMMON (20°) -->
                <g transform="rotate(20 130 140)">
                  <use href="#wedgeDiamond" x="130" y="61" fill="#BFDBFE" />
                  <text x="130" y="75" font-size="8.6" letter-spacing="0.03em">COMMON</text>
                </g>

                <!-- 2. +50 (60°) -->
                <g transform="rotate(60 130 140)">
                  <use href="#wedgeCoin" x="130" y="59" />
                  <text x="130" y="76" font-size="10.2">+50</text>
                </g>

                <!-- 3. RARE (100°) -->
                <g transform="rotate(100 130 140)">
                  <use href="#wedgeDiamond" x="130" y="61" fill="#FDE68A" />
                  <text x="130" y="75" font-size="9.2" letter-spacing="0.04em">RARE</text>
                </g>

                <!-- 4. +100 (140°) -->
                <g transform="rotate(140 130 140)">
                  <use href="#wedgeCoin" x="130" y="59" />
                  <text x="130" y="76" font-size="10.2">+100</text>
                </g>

                <!-- 5. LEGEND (180°) -->
                <g transform="rotate(180 130 140)">
                  <use href="#wedgeDiamond" x="130" y="61" fill="#FEF08A" />
                  <text x="130" y="75" font-size="8.6" letter-spacing="0.03em">LEGEND</text>
                </g>

                <!-- 6. MYTHIC (220°) -->
                <g transform="rotate(220 130 140)">
                  <use href="#wedgeDiamond" x="130" y="61" fill="#7DD3FC" />
                  <text x="130" y="75" font-size="8.8" letter-spacing="0.03em">MYTHIC</text>
                </g>

                <!-- 7. +200 (260°) -->
                <g transform="rotate(260 130 140)">
                  <use href="#wedgeCoin" x="130" y="59" />
                  <text x="130" y="76" font-size="10.2">+200</text>
                </g>

                <!-- 8. ASTRAL (300°) -->
                <g transform="rotate(300 130 140)">
                  <use href="#wedgeDiamond" x="130" y="61" fill="#DDD6FE" />
                  <text x="130" y="75" font-size="8.8" letter-spacing="0.03em">ASTRAL</text>
                </g>

                <!-- 9. SERAPHIC (340°) -->
                <g transform="rotate(340 130 140)">
                  <use href="#wedgeDiamond" x="130" y="61" fill="#FECDD3" />
                  <text x="130" y="75" font-size="8.2" letter-spacing="0.02em">SERAPHIC</text>
                </g>
              </g>
            </g>

            <!-- Static Glossy Sheen Over Wedges -->
            <circle cx="130" cy="140" r="105" fill="url(#wheelSheen)" />

            <!-- Center Hub: Glossy Royal Purple Circle + Crisp Metallic Gold Ring + Bold White SPIN -->
            <circle cx="130" cy="140" r="35" fill="#000000" fill-opacity="0.34" />
            <circle cx="130" cy="140" r="32.5" fill="url(#hubPurple)" stroke="url(#rimGold)" stroke-width="3.2" />
            <circle cx="130" cy="140" r="29" fill="none" stroke="#FFFFFF" stroke-opacity="0.16" stroke-width="1" />
            <text x="130" y="144.5" font-family="Inter, sans-serif" font-weight="700" font-size="13.5" letter-spacing="0.08em" fill="#FFFFFF" text-anchor="middle">SPIN</text>

            <!-- Iconic Top 12 O'Clock Faceted Emerald-Teal Diamond Pointer -->
            <g filter="url(#ptrShadow)" transform="translate(130, 32)">
              <!-- Top Light Facet -->
              <polygon points="0,-20 12.5,-1 0,2 -12.5,-1" fill="url(#ptrTop)" />
              <!-- Bottom Deeper Emerald Facet -->
              <polygon points="0,2 12.5,-1 0,18 -12.5,-1" fill="url(#ptrBot)" />
              <!-- Inner Bright Left Highlight -->
              <polygon points="0,-16 -9.5,-1 0,1" fill="#CCFBF1" fill-opacity="0.55" />
              <!-- Crisp White-Gold Outline -->
              <polygon points="0,-20 12.5,-1 0,18 -12.5,-1" fill="none" stroke="#FEF3C7" stroke-width="1.65" stroke-linejoin="round" />
            </g>
          </svg>`;

export const STACKER_SVG = `<svg viewBox="0 0 156 118" class="arc-stacker-svg" aria-hidden="true">
              <defs>
                <!-- Midnight Night Sky Gradient -->
                <linearGradient id="nightSky" x1="0%" y1="0%" x2="0%" y2="100%">
                  <stop offset="0%" stop-color="#0E152B" />
                  <stop offset="68%" stop-color="#0B1021" />
                  <stop offset="100%" stop-color="#0A0E1B" />
                </linearGradient>

                <!-- Pale Yellow Moon Halo -->
                <radialGradient id="moonGlow" cx="50%" cy="50%" r="50%">
                  <stop offset="0%" stop-color="#F3E8C8" stop-opacity="0.34" />
                  <stop offset="55%" stop-color="#F3E8C8" stop-opacity="0.09" />
                  <stop offset="100%" stop-color="#F3E8C8" stop-opacity="0" />
                </radialGradient>

                <!-- Subtle Glossy Bevel Gradient Over Lego Bricks -->
                <linearGradient id="brickBevel" x1="0%" y1="0%" x2="0%" y2="100%">
                  <stop offset="0%" stop-color="#FFFFFF" stop-opacity="0.28" />
                  <stop offset="32%" stop-color="#FFFFFF" stop-opacity="0.06" />
                  <stop offset="72%" stop-color="#000000" stop-opacity="0.04" />
                  <stop offset="100%" stop-color="#000000" stop-opacity="0.34" />
                </linearGradient>

                <!-- Purple Suspended Brick Gradient -->
                <linearGradient id="purpleBrick" x1="0%" y1="0%" x2="0%" y2="100%">
                  <stop offset="0%" stop-color="#B975FA" />
                  <stop offset="55%" stop-color="#9333EA" />
                  <stop offset="100%" stop-color="#6B21A8" />
                </linearGradient>
              </defs>

              <!-- Night Sky Fill -->
              <rect width="156" height="118" fill="url(#nightSky)" />

              <!-- 5 Tiny Subtle Star Pinpoints -->
              <g fill="#E2E8F0">
                <circle cx="24" cy="36" r="0.85" opacity="0.5" />
                <circle cx="52" cy="14" r="0.7" opacity="0.4" />
                <circle cx="91" cy="24" r="0.8" opacity="0.45" />
                <circle cx="144" cy="48" r="0.75" opacity="0.38" />
                <circle cx="32" cy="64" r="0.7" opacity="0.32" />
              </g>

              <!-- Glowing Pale-Yellow Full Moon in Upper-Right with 2 Soft Craters -->
              <circle cx="127" cy="21" r="24" fill="url(#moonGlow)" />
              <circle cx="127" cy="21" r="10.5" fill="#F3E8C8" />
              <circle cx="124.2" cy="18.6" r="2.1" fill="#E3D4AA" />
              <circle cx="130.6" cy="23.2" r="1.45" fill="#E3D4AA" />

              <!-- Subtle Dark Indigo City Skyline Silhouette Along Bottom Edge -->
              <g fill="#121A33" opacity="0.85">
                <rect x="0" y="92" width="16" height="26" />
                <rect x="18" y="84" width="14" height="34" />
                <rect x="34" y="96" width="13" height="22" />
                <rect x="114" y="94" width="14" height="24" />
                <rect x="130" y="85" width="15" height="33" />
                <rect x="146" y="95" width="12" height="23" />
              </g>
              <!-- Tiny Dim Window Specks on Distant Buildings -->
              <g fill="#475569" opacity="0.4">
                <rect x="4" y="97" width="2" height="2" />
                <rect x="9" y="102" width="2" height="2" />
                <rect x="22" y="90" width="2" height="2" />
                <rect x="26" y="96" width="2" height="2" />
                <rect x="134" y="91" width="2" height="2" />
                <rect x="139" y="97" width="2" height="2" />
              </g>

              <!-- Thin Horizontal Crane Wire / Track Across Upper Sky -->
              <line x1="0" y1="26" x2="156" y2="26" stroke="#334155" stroke-opacity="0.72" stroke-width="1" />

              <!-- Animated Crane Trolley + Vertical Cable + Mechanical Claw + Purple 2-Stud Lego Brick -->
              <g class="crane-trolley">
                <!-- Dark Steel Trolley Carriage -->
                <rect x="70.5" y="24.2" width="15" height="3.8" rx="1.4" fill="#334155" stroke="#64748B" stroke-width="0.6" />
                <circle cx="73.2" cy="26.1" r="1.05" fill="#94A3B8" />
                <circle cx="82.8" cy="26.1" r="1.05" fill="#94A3B8" />

                <!-- Vertical Cable -->
                <line x1="78" y1="28" x2="78" y2="41.5" stroke="#64748B" stroke-width="1.2" />

                <!-- Mechanical Crane Claw Grip -->
                <rect x="73.5" y="40.5" width="9" height="3.2" rx="1" fill="#475569" />
                <rect x="76.5" y="41.2" width="3" height="1.6" rx="0.6" fill="#FACC15" />
                <path d="M74 43.5 L72.5 47.5 M82 43.5 L83.5 47.5" stroke="#94A3B8" stroke-width="1.25" stroke-linecap="round" />

                <!-- Glossy 2D Purple Lego Brick with 2 Tiny Rounded Studs on Top -->
                <rect x="71" y="45.2" width="3.8" height="2.2" rx="0.9" fill="#C084FC" />
                <rect x="81.2" y="45.2" width="3.8" height="2.2" rx="0.9" fill="#C084FC" />
                <rect x="66" y="46.8" width="24" height="8.5" rx="2" fill="url(#purpleBrick)" />
                <rect x="66.5" y="47.3" width="23" height="1.5" rx="0.7" fill="#E9D5FF" fill-opacity="0.55" />
              </g>

              <!-- 2D FRONT-VIEW STACKED TOWER OF 8 BEVELED LEGO BRICKS (BOTTOM CENTER) -->
              <!-- Layer 8 (Top): Vibrant Rose Pink (#F472B6) -->
              <g>
                <rect x="69" y="59.8" width="3.5" height="1.8" rx="0.8" fill="#F9A8D4" />
                <rect x="83.5" y="59.8" width="3.5" height="1.8" rx="0.8" fill="#F9A8D4" />
                <rect x="66" y="61" width="24" height="6.8" rx="1.6" fill="#F472B6" />
                <rect x="66" y="61" width="24" height="6.8" rx="1.6" fill="url(#brickBevel)" />
              </g>

              <!-- Layer 7: Sunny Yellow (#FACC15) -->
              <g>
                <rect x="68" y="66.8" width="3.5" height="1.7" rx="0.8" fill="#FEF08A" />
                <rect x="84.5" y="66.8" width="3.5" height="1.7" rx="0.8" fill="#FEF08A" />
                <rect x="64.5" y="67.8" width="27" height="6.8" rx="1.6" fill="#FACC15" />
                <rect x="64.5" y="67.8" width="27" height="6.8" rx="1.6" fill="url(#brickBevel)" />
              </g>

              <!-- Layer 6: Bright Cobalt Blue (#3B82F6) -->
              <g>
                <rect x="65" y="73.6" width="3.6" height="1.7" rx="0.8" fill="#93C5FD" />
                <rect x="87.4" y="73.6" width="3.6" height="1.7" rx="0.8" fill="#93C5FD" />
                <rect x="61.5" y="74.6" width="33" height="6.8" rx="1.6" fill="#3B82F6" />
                <rect x="61.5" y="74.6" width="33" height="6.8" rx="1.6" fill="url(#brickBevel)" />
              </g>

              <!-- Layer 5: Coral Red (#D9534F) -->
              <g>
                <rect x="61.5" y="80.4" width="3.6" height="1.7" rx="0.8" fill="#FCA5A5" />
                <rect x="90.9" y="80.4" width="3.6" height="1.7" rx="0.8" fill="#FCA5A5" />
                <rect x="57.5" y="81.4" width="41" height="6.8" rx="1.6" fill="#D9534F" />
                <rect x="57.5" y="81.4" width="41" height="6.8" rx="1.6" fill="url(#brickBevel)" />
              </g>

              <!-- Layer 4: Mustard Gold (#C9A227) -->
              <g>
                <rect x="55" y="87.2" width="3.8" height="1.7" rx="0.8" fill="#FDE68A" />
                <rect x="97.2" y="87.2" width="3.8" height="1.7" rx="0.8" fill="#FDE68A" />
                <rect x="50.5" y="88.2" width="55" height="6.8" rx="1.6" fill="#C9A227" />
                <rect x="50.5" y="88.2" width="55" height="6.8" rx="1.6" fill="url(#brickBevel)" />
              </g>

              <!-- Layer 3: Emerald Green (#2E8B57) -->
              <g>
                <rect x="47" y="94" width="4" height="1.7" rx="0.8" fill="#6EE7B7" />
                <rect x="105" y="94" width="4" height="1.7" rx="0.8" fill="#6EE7B7" />
                <rect x="42.5" y="95" width="71" height="6.8" rx="1.6" fill="#2E8B57" />
                <rect x="42.5" y="95" width="71" height="6.8" rx="1.6" fill="url(#brickBevel)" />
              </g>

              <!-- Layer 2: Warm Terracotta Brown (#9A5B32) -->
              <g>
                <rect x="40" y="100.8" width="4" height="1.7" rx="0.8" fill="#D99B6C" />
                <rect x="112" y="100.8" width="4" height="1.7" rx="0.8" fill="#D99B6C" />
                <rect x="35" y="101.8" width="86" height="6.8" rx="1.6" fill="#9A5B32" />
                <rect x="35" y="101.8" width="86" height="6.8" rx="1.6" fill="url(#brickBevel)" />
              </g>

              <!-- Layer 1 (Base — Widest): Slate Grey (#475569) -->
              <g>
                <rect x="33" y="108.6" width="90" height="7" rx="1.8" fill="#475569" />
                <rect x="33" y="108.6" width="90" height="7" rx="1.8" fill="url(#brickBevel)" />
              </g>
            </svg>`;

export const MINES_SVG = `<svg viewBox="0 0 118 118" class="arc-mines-svg" aria-hidden="true">
              <defs>
                <!-- Soft Inner Green Glow for Revealed Diamond Tiles -->
                <radialGradient id="safeTileGlow" cx="50%" cy="50%" r="60%">
                  <stop offset="0%" stop-color="#22C55E" stop-opacity="0.26" />
                  <stop offset="100%" stop-color="#144A2E" stop-opacity="0" />
                </radialGradient>

                <!-- Warm Inner Red Glow for Bomb Tile -->
                <radialGradient id="bombTileGlow" cx="50%" cy="50%" r="60%">
                  <stop offset="0%" stop-color="#EF4444" stop-opacity="0.34" />
                  <stop offset="100%" stop-color="#551B1C" stop-opacity="0" />
                </radialGradient>

                <!-- Round Dark Charcoal Bomb Sphere Gradient -->
                <radialGradient id="bombBody" cx="35%" cy="32%" r="68%">
                  <stop offset="0%" stop-color="#525B6B" />
                  <stop offset="45%" stop-color="#2A303B" />
                  <stop offset="100%" stop-color="#151921" />
                </radialGradient>

                <!-- Reusable Unrevealed Tile (Matte Dark Navy-Slate #232E40 + #324056 Border) -->
                <g id="tileUnrevealed">
                  <rect x="0" y="0" width="32" height="32" rx="7" fill="#232E40" stroke="#324056" stroke-width="1.15" />
                  <path d="M5 1.3 H27" stroke="#FFFFFF" stroke-opacity="0.10" stroke-width="1" stroke-linecap="round" />
                </g>

                <!-- Reusable Safe Diamond Tile (#144A2E + #23784B Border + Multi-Faceted Icy Cyan-White Diamond) -->
                <g id="tileDiamond">
                  <rect x="0" y="0" width="32" height="32" rx="7" fill="#144A2E" stroke="#23784B" stroke-width="1.15" />
                  <rect x="1" y="1" width="30" height="30" rx="6" fill="url(#safeTileGlow)" />
                  <!-- Crisp Multi-Faceted Icy Cyan-White Classic Cut Diamond -->
                  <g transform="translate(16, 16.5)">
                    <!-- Crown Top Table -->
                    <polygon points="-5.4,-6.8 5.4,-6.8 9.2,-2.2 -9.2,-2.2" fill="#BAE6FD" />
                    <polygon points="-3.8,-6.8 3.8,-6.8 4.8,-2.2 -4.8,-2.2" fill="#FFFFFF" />
                    <!-- Bright Left Upper Facet -->
                    <polygon points="-9.2,-2.2 -4.8,-2.2 0,7.8" fill="#38BDF8" />
                    <!-- Luminous Center Lower Facet -->
                    <polygon points="-4.8,-2.2 4.8,-2.2 0,7.8" fill="#7DD3FC" />
                    <!-- Deep Crisp Right Lower Facet -->
                    <polygon points="4.8,-2.2 9.2,-2.2 0,7.8" fill="#0284C7" />
                    <!-- Top Left Specular Edge Highlight -->
                    <polygon points="-5.4,-6.8 -3.8,-6.8 -4.8,-2.2 -9.2,-2.2" fill="#E0F2FE" />
                  </g>
                </g>
              </defs>

              <!-- Grid Coordinates: 3 tiles of 32px + 2 gaps of 5px = 106px, centered at offset (6, 6) -->
              <!-- Row 1: Unrevealed [0,0], Diamond [0,1], Unrevealed [0,2] -->
              <use href="#tileUnrevealed" x="6" y="6" />
              <use href="#tileDiamond" x="43" y="6" />
              <use href="#tileUnrevealed" x="80" y="6" />

              <!-- Row 2: Diamond [1,0], BOMB [1,1], Unrevealed [1,2] -->
              <use href="#tileDiamond" x="6" y="43" />

              <!-- Center Bomb Tile [1,1]: Crimson-Maroon Square + Sleek Round Charcoal Bomb + Lit Spark Fuse -->
              <g transform="translate(43, 43)">
                <rect x="0" y="0" width="32" height="32" rx="7" fill="#551B1C" stroke="#8C2C2E" stroke-width="1.2" />
                <rect x="1" y="1" width="30" height="30" rx="6" fill="url(#bombTileGlow)" />

                <!-- Short Curved Fuse -->
                <path d="M17.2 12.2 C18.2 9.8 19.6 9 20.6 8.6" fill="none" stroke="#B49A78" stroke-width="1.6" stroke-linecap="round" />

                <!-- Metallic Fuse Cap Collar -->
                <rect x="15.2" y="10.8" width="4.4" height="2.8" rx="0.9" transform="rotate(28 17.4 12.2)" fill="#4B5563" stroke="#1F2937" stroke-width="0.6" />

                <!-- Classic Round Charcoal Bomb Sphere -->
                <circle cx="14.6" cy="18.2" r="7.4" fill="url(#bombBody)" />
                <!-- Glossy Specular Reflection Highlight -->
                <ellipse cx="12.1" cy="15.4" rx="2.4" ry="1.5" transform="rotate(-35 12.1 15.4)" fill="#FFFFFF" fill-opacity="0.28" />

                <!-- Bright Orange-Yellow Spark Star at Fuse Tip -->
                <g class="fuse-spark">
                  <circle cx="20.8" cy="8.5" r="4.2" fill="#F97316" fill-opacity="0.35" />
                  <polygon points="20.8,4.1 21.8,7.1 25,6.8 22.4,8.8 24.3,11.6 21.3,10 19.5,12.4 19.8,9.4 16.9,8.4 19.8,7.5" fill="#F97316" />
                  <polygon points="20.8,5.6 21.4,7.5 23.4,7.4 21.8,8.7 22.8,10.4 21,9.5 19.8,10.9 20.1,9.1 18.4,8.5 20.2,7.9" fill="#FEF08A" />
                </g>
              </g>

              <use href="#tileUnrevealed" x="80" y="43" />

              <!-- Row 3: Unrevealed [2,0], Diamond [2,1], Diamond [2,2] -->
              <use href="#tileUnrevealed" x="6" y="80" />
              <use href="#tileDiamond" x="43" y="80" />
              <use href="#tileDiamond" x="80" y="80" />
            </svg>`;

export const MAZE_SVG = `<svg viewBox="0 0 204 132" preserveAspectRatio="xMidYMid slice" class="arc-maze-svg" aria-hidden="true">
            <defs>
              <!-- Smooth Left Fade Into Card Background -->
              <linearGradient id="mazeEdgeFade" x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stop-color="#0D142E" stop-opacity="1" />
                <stop offset="22%" stop-color="#0D142E" stop-opacity="0.72" />
                <stop offset="48%" stop-color="#0D142E" stop-opacity="0" />
              </linearGradient>

              <!-- Classic Golden Arcade Chaser Gradient -->
              <radialGradient id="chaserGold" cx="38%" cy="32%" r="65%">
                <stop offset="0%" stop-color="#FFF099" />
                <stop offset="52%" stop-color="#FACC15" />
                <stop offset="100%" stop-color="#D97706" />
              </radialGradient>

              <!-- Coral-Red Ghost Gradient -->
              <linearGradient id="ghostRed" x1="0%" y1="0%" x2="0%" y2="100%">
                <stop offset="0%" stop-color="#FB7185" />
                <stop offset="100%" stop-color="#F43F5E" />
              </linearGradient>

              <!-- Vibrant Violet Ghost Gradient -->
              <linearGradient id="ghostViolet" x1="0%" y1="0%" x2="0%" y2="100%">
                <stop offset="0%" stop-color="#C084FC" />
                <stop offset="100%" stop-color="#A855F7" />
              </linearGradient>

              <!-- Glowing Power-Orb Aura -->
              <radialGradient id="orbGlow" cx="50%" cy="50%" r="50%">
                <stop offset="0%" stop-color="#FDE68A" stop-opacity="0.7" />
                <stop offset="100%" stop-color="#FDE68A" stop-opacity="0" />
              </radialGradient>
            </defs>

            <!-- Deep Navy-Indigo Maze Floor -->
            <rect width="204" height="132" fill="#0B1126" />

            <!-- Outer Soft Cobalt Glow Pass -->
            <g fill="none" stroke="#2563EB" stroke-opacity="0.32" stroke-width="5.5" stroke-linecap="round" stroke-linejoin="round">
              <rect x="64" y="-8" width="60" height="42" rx="10" />
              <rect x="148" y="-8" width="64" height="42" rx="10" />
              <rect x="14" y="94" width="54" height="46" rx="10" />
              <rect x="158" y="56" width="52" height="23" rx="10" />
              <rect x="94" y="96" width="44" height="44" rx="10" />
            </g>

            <!-- Crisp Double-Line Cobalt Maze Walls -->
            <g fill="#12214A" stroke="#60A5FA" stroke-width="1.75" stroke-linejoin="round">
              <rect x="64" y="-8" width="60" height="42" rx="10" />
              <rect x="148" y="-8" width="64" height="42" rx="10" />
              <rect x="14" y="94" width="54" height="46" rx="10" />
              <rect x="158" y="56" width="52" height="23" rx="10" />
              <rect x="94" y="96" width="44" height="44" rx="10" />
            </g>

            <!-- Inner Wall Highlight Pass -->
            <g fill="none" stroke="#93C5FD" stroke-opacity="0.34" stroke-width="0.9">
              <rect x="68" y="-4" width="52" height="34" rx="7" />
              <rect x="152" y="-4" width="56" height="34" rx="7" />
              <rect x="18" y="98" width="46" height="38" rx="7" />
              <rect x="162" y="60" width="44" height="15" rx="7" />
              <rect x="98" y="100" width="36" height="36" rx="7" />
            </g>

            <!-- Warm-Gold Pellet Dots Along Corridor -->
            <g fill="#FDE68A">
              <circle cx="110" cy="64" r="2.5" />
              <circle cx="126" cy="64" r="2.5" />
              <circle cx="136" cy="49" r="2.5" />
              <circle cx="136" cy="32" r="2.5" />
              <!-- Larger Glowing Power-Orb -->
              <circle cx="136" cy="15" r="10.5" fill="url(#orbGlow)" />
              <circle cx="136" cy="15" r="4.4" fill="#FEF3C7" />
              <circle cx="80" cy="106" r="2.3" fill-opacity="0.8" />
              <circle cx="80" cy="120" r="2.3" fill-opacity="0.65" />
            </g>

            <!-- Iconic Golden Wedge-Mouth Chaser (No Smiley Face) -->
            <g transform="translate(80, 64)">
              <circle r="20" fill="#FACC15" fill-opacity="0.14" />
              <path d="M0 0 L13.8 -9.2 A16.5 16.5 0 1 0 13.8 9.2 Z" fill="url(#chaserGold)" />
              <path d="M-8.5 -8.5 A12 12 0 0 1 5 -11" fill="none" stroke="#FFFBEB" stroke-opacity="0.55" stroke-width="1.9" stroke-linecap="round" />
            </g>

            <!-- Ghost 1: Coral-Red Looking Toward Chaser -->
            <g transform="translate(42, 32)">
              <circle r="15" fill="#F43F5E" fill-opacity="0.16" />
              <path d="M-10 9.5 V-1.5 A10 10 0 0 1 10 -1.5 V9.5 L6.7 6.8 L3.3 9.5 L0 6.8 L-3.3 9.5 L-6.7 6.8 Z" fill="url(#ghostRed)" />
              <ellipse cx="-3.6" cy="-1.5" rx="2.9" ry="3.4" fill="#FFFFFF" />
              <ellipse cx="4" cy="-1.5" rx="2.9" ry="3.4" fill="#FFFFFF" />
              <circle cx="-2.4" cy="-0.4" r="1.45" fill="#1E1B4B" />
              <circle cx="5.2" cy="-0.4" r="1.45" fill="#1E1B4B" />
            </g>

            <!-- Ghost 2: Vibrant Violet Looking Toward Chaser -->
            <g transform="translate(168, 104)">
              <circle r="15" fill="#A855F7" fill-opacity="0.18" />
              <path d="M-10 9.5 V-1.5 A10 10 0 0 1 10 -1.5 V9.5 L6.7 6.8 L3.3 9.5 L0 6.8 L-3.3 9.5 L-6.7 6.8 Z" fill="url(#ghostViolet)" />
              <ellipse cx="-3.8" cy="-1.5" rx="2.9" ry="3.4" fill="#FFFFFF" />
              <ellipse cx="3.8" cy="-1.5" rx="2.9" ry="3.4" fill="#FFFFFF" />
              <circle cx="-5" cy="-2.4" r="1.45" fill="#1E1B4B" />
              <circle cx="2.6" cy="-2.4" r="1.45" fill="#1E1B4B" />
            </g>

            <!-- Smooth Left Edge Blend -->
            <rect width="204" height="132" fill="url(#mazeEdgeFade)" />
          </svg>`;


export const COIN_SVG = `<svg viewBox="0 0 20 20" fill="none" aria-hidden="true">
  <circle cx="10" cy="10" r="8.5" fill="#F5B041" />
  <circle cx="10" cy="10" r="6.4" fill="#E09422" stroke="#FCE39D" stroke-opacity="0.65" stroke-width="0.9" />
  <path d="M10 6.3L12.3 10L10 13.7L7.7 10L10 6.3Z" fill="#FFF4CC" />
</svg>`;
