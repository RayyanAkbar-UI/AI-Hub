# ADR-021 — How the browser extension gets access, hands text over, and what a hostile page can do

Date: 2026-12-25
Status: accepted. Rayyan, 2026-12-25, with the merge of P4-02 (PR 42).
Owner: EXT (P4-02), reviewed by QA

## Problem

ADR-019 fixes what the extension may do: it reads selected text after a click, shows it, and gives it to the page of AI Hub after a second click. It leaves open how a tab of AI Hub is found without the permission `tabs`, how the extension knows that the page has the text, and what a hostile page can still do. Trying it in Chromium 159 showed two more questions: Chrome closes the popup of an extension when its permission question appears, and the selection of a password field gives one dot for each character.

## Decision

### Reading

- The button opens a popup. The extension has no background worker and no script that runs on pages by itself.
- One script runs once in every frame that Chrome opens after the click. It is apart from the scripts of the page and changes nothing. It returns the selection of the frame, or only its length above 100,000 characters.
- The frame with the focus counts, or else the first one with a selection. If the focus is in a frame of another site, the popup says that this part can't be read.
- A frame is read only if it and all pages around it have the same origin, so the same address up to the port. The script checks this before it reads anything. Chrome alone is not enough: with the access to 127.0.0.1 it also opens such frames inside pages of other sites.
- The script finds the focused field first, also inside closed parts of a page, and reads nothing from a password field. A field that is marked as a password or a one-time code counts as one, also while the page shows it as plain text.
- The text is read once. If the page changes it afterwards, the popup still has the old text, and exactly that is sent.
- `cleanSelection` takes out what nobody can see: control, direction, tag and other hidden signs, and joiners and variation selectors where no writing or emoji needs them. The popup says how many were left out. The contract refuses text that is not clean, so the page of AI Hub does not depend on the extension for this.
- Above 8,000 characters nothing is sent and nothing is cut.

### Access to 127.0.0.1

- At the first handover the popup has no "send" button. It opens a page of the extension that explains the access and then lets Chrome ask. That page stays open and explains a no and a yes.
- After a yes, the person goes back and clicks the button again. The text is still selected there. So no text is kept between the two steps.

### Handover

- With the access to 127.0.0.1, Chrome shows the extension the addresses of such tabs, and only of those. It takes the tab with the right port that was used last. A sleeping tab is left out. If there is none, it opens one in the background.
- The page says on its `<html>` element whether it takes a selection: `data-selection` is `ready` or `signed_out`. The extension sends nothing until it is `ready`. The page sets `ready` when it listens, and `signed_out` with the end of the session, before the screen changes.
- The text goes as a window message with the exact address of the page. If the tab has moved to another address, the browser drops it.
- The page answers with the same ID when the text is on the screen. Only this answer counts as received. Without it, the extension says that nothing is confirmed.
- The tab comes to the front only after that, because the popup closes with it. After a problem the popup stays and explains it, and a tab that it opened for nothing is closed.

### On the page of AI Hub

- It takes a message only from its own window and origin, in the exact form, and each ID once. A new text replaces one that was not used, and the page says so.
- The text is shown as text, with a note that it comes from outside. The address is not a link.
- "Put into the instructions" changes the draft and nothing else. If there is a draft already, the person chooses between adding and replacing. Nothing here can start a task.
- The panel lives in memory. A sign-out or a reload removes it.

### Smaller points

- The extension does not work in private windows (`incognito: not_allowed`), so their text can't reach a normal one.
- It stores the language, the theme and the port. The choice to send the title and the address is off again at every click.
- The language starts in Indonesian whatever the browser says. The description in Chrome's own list can't follow the switch and stays Indonesian. The name and the tooltip are "AI Hub".
- It has no icon, so Chrome shows a letter. The approved icon belongs to the Windows app, and its use here is a decision of its own.
- `src/chrome.d.ts` has the few types of the Chrome API that are used, written by hand. No package was added.
- Its pages are marked as not to be translated, because Chrome would send their content to a translation service.

## What a hostile page can still do

| Attempt | Result |
| --- | --- |
| Show other text than it lets the person select | Possible on any page. The popup shows what was really selected, before anything is sent |
| Embed a page of 127.0.0.1 or of another site, also in several layers | Its selection is not read, with and without the access to 127.0.0.1 |
| Change the selection after the click | No effect |
| Hide signs in the text | Taken out and counted |
| Write instructions to an AI into the text | They arrive as text that the person sees. After "Put into the instructions" they are part of the question, like anything pasted |
| Send the same message or the answer from its own tab | No effect. The messages count only inside the tab of AI Hub |
| Open AI Hub in a frame and send the message | AI Hub can't be shown in a frame |

## Limits

- Another program that uses the port of AI Hub can claim to be ready and then gets the text. The extension can't tell the difference.
- Another extension with access to 127.0.0.1, or a program that controls the browser, can send a text to the page or read it there. The page only ever shows it.
- Chrome's permission covers every port of 127.0.0.1. The code uses only the chosen one.
- A password that a page shows as plain text in a field without the usual marks is read like any other text, if the person selects it.
- PDF files, pages of Chrome, its store and frames of another origin, for example of a subdomain or another port, can't be read.
- A joiner at the very end of a word is taken out. A few older spellings, for example in Malayalam, look slightly different then.
- If the person closes the popup while it sends, the text can still arrive, but the tab does not come to the front.

## Tests

- The tests press the real button of the built extension in Chromium. They run in the browser job of GitHub without a change of the workflow.
- Nobody can press "Allow" in Chrome's question there. So the tests of the handover use a copy of the build with this access from the start. One line of its manifest differs. The page that asks is tested with a stand-in for Chrome's answer.
- The whole way with the unchanged build and Chrome's real question, with a no and a yes, was tried once by a script in Chromium with a window on Linux. It is not part of CI.
- Not tested: Chrome on Windows, and any browser other than Chromium 159.

## Rejected

| Alternative | Reason |
| --- | --- |
| Ask for the access in the popup | Chrome closes it with the question, and nobody could explain a no |
| Keep the text in a background worker until the access is there | More parts, and text would stay in memory after the popup is closed |
| The permission `tabs` | It shows the addresses of all tabs |
| Show hidden signs with marks and send them | They would be invisible again in the question |
| A panel at the side of the browser | It needs a further permission |

## Rollback

Revert the pull request. Nothing is stored on the server, and nothing else uses these parts.
