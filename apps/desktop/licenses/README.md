# License texts kept by hand

`scripts/licenses.ts` reads license texts from the Rust packages themselves. These files cover the parts that bring none.

| File                  | Used for                                                                                                                           | Source                                                                                   |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `webview2-loader.txt` | The Microsoft WebView2 loader, a static library inside `webview2-com-sys`                                                          | `LICENSE.txt` in the NuGet package `Microsoft.Web.WebView2` 1.0.4402.50                  |
| `nsis.txt`            | The installer program (zlib/libpng license)                                                                                        | The NSIS license, as in the Debian package `nsis-common` 3.09. The build uses NSIS 3.13. |
| `alloc-stdlib.txt`    | `alloc-stdlib`                                                                                                                     | `LICENSE` of `alloc-no-stdlib` 3.0.0, which comes from the same repository               |
| `mit.txt`             | `webview2-com`, `webview2-com-sys` and the Rust standard library, which name the MIT license without a license file in the package | Standard MIT text                                                                        |
