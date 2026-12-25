# AI Hub extension for Chrome

Sends text that a person has selected on a page to AI Hub on the same computer. It is a development build. **It has not been approved for installation on the founder's laptop, for other people or for the Chrome Web Store.** Use it only in a separate browser profile for development.

## What it does

1. The person selects text on a page and clicks the AI Hub button.
2. The extension shows the text. Nothing has left the page yet. The title and the address of the page are off unless the person switches them on.
3. After a second click, it gives the text to the page of the local AI Hub server. That page shows it and waits. No task starts by itself.

Chrome allows access to `127.0.0.1` only after a question, which a page of the extension explains at the first time. The popup of an extension closes when Chrome asks, so the person clicks the button once more afterwards.

## What it does not do

- It reads nothing without a click, never a password field, and never the rest of the page.
- It makes no request, has no key or session, and stores only the language, the theme and the port.
- It does not work in private windows, in PDF files or on Chrome's own pages.

## Build and load

```
pnpm --filter @ai-hub/extension build
```

Then open `chrome://extensions`, switch on developer mode, choose "Load unpacked" and take the folder `apps/extension/dist`. The local server is described in `apps/api/README.md`. To take the permission back, open the details of the extension in `chrome://extensions`, or remove it there.

ADR-019 and ADR-021 in `docs/decisions` have the rules and the limits.
