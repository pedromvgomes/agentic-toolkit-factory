---
description: In the Mac app's menu bar panel, send every action through `useSend`, so a second press does not send it again.
---

# Send every action of the menu bar panel through `useSend`

A second press can come before the mutation's pending state is drawn, which sends a merge, an answer or a
pause twice.

## Applies to

Buttons in `source/app/ui/src/panel/` that change something on the Factory.

## Example

`const send = useSend(useSendForFixes())` then `onClick={() => send(variables)}`, never `mutate(variables)`
from the press. While it is pending the button takes `aria-disabled`, not `disabled`, which drops its focus.
