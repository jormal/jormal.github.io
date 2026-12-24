# libheif-js vendor files

This directory vendors the unmodified decoder entry required by the Photo Reviewer.

- Package: `libheif-js@1.23.7`
- Source: `https://registry.npmjs.org/libheif-js/-/libheif-js-1.23.7.tgz`
- Retrieved: 2026-12-23
- Tarball integrity (SRI SHA-512): `sha512-jX25Uc3WYfIG3w3FJAMOIsW+H1mbnjcTA9S0E+a272o4WKQNgUBXMhWpPFijvwzHU2D0nKVuNx0zJY4qYk0dwg==`

Included files, copied byte-for-byte from that tarball:

- `LICENSE` — SHA-256 `e3a994d82e644b03a792a930f574002658412f62407f5fee083f2555c5f23118`
- `libheif-wasm/LICENSE` — SHA-256 `fa81ce652315b013359d6e8e4744335f31a50c7c192907176d3632f78a3b4596`
- `libheif-wasm/libheif-bundle.mjs` — SHA-256 `14edb3c35672a4d535e53ec0335863d83f206fe7ed32ce10fdd73c397ab5fec0`

The Photo Reviewer dynamically imports `libheif-wasm/libheif-bundle.mjs` only after
native HEIC decoding fails. The default export is a factory: call it to obtain the
module object, then use `new libheif.HeifDecoder()`, `decoder.decode(uint8Array)`,
`image.get_width()`, `image.get_height()`, `image.display({ data, width, height },
callback)`, and `image.free()`. It is loaded in a module Worker. The bundle embeds
WASM, so it does not request a separate `.wasm` file.

The package's pure-JS build, classic bundles, split `.wasm` loader and binary,
TypeScript declarations, Node-only entries, package README, and other package files
are intentionally excluded: the module Worker uses only the embedded-WASM ESM entry.

To update, download the requested version's npm registry tarball, verify its npm
integrity hash, copy only the three files above without editing them, recalculate the
SHA-256 values, and update this note and the HEIC dependency wiki page. Do not run a
formatter on this directory.

## License

The original license texts and upstream references below were checked on 2026-12-24.
`libheif-js` and libheif are LGPL-3.0; their license texts are included above.
The embedded WASM also links the HEVC decoder libde265. libde265 is distributed under
the GNU LGPL version 3; its separate license text is not present in this tarball.
This project distributes unmodified upstream files. Corresponding source is available
from [libheif](https://github.com/strukturag/libheif),
[libde265](https://github.com/strukturag/libde265), and the
[libheif-js build](https://github.com/catdad-experiments/libheif-js).
