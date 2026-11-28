# respond.io with a Telegram bot

A respond.io workspace on its free 7 day trial, with a Telegram bot connected as a channel. It was set up on 2026-11-28 to see how a customer messaging inbox takes in a message that a Hermes agent could later read.

## What ran

1. A workspace was created on the Growth plan trial, with no card.
2. A new Telegram bot was made through BotFather.
3. In respond.io, Channels, Telegram, Connect an existing bot took the bot's token and reported that Telegram was connected.
4. A test message was sent to the bot: "Order 1042 has not arrived yet and I would like a refund".
5. The message arrived in the respond.io inbox as a new conversation from the sender, and the workspace added the Lifecycle stage New Lead on its own.

The screenshot is [test-runs/respond-io-inbox-telegram.png](test-runs/respond-io-inbox-telegram.png), taken after the message arrived.

## What did not run

No workflow, assignment rule or AI Agent was built in respond.io, and no reply was sent from it. The WhatsApp channel in respond.io was not connected, since it needs a business number and Meta verification. The trial ends on 2026-12-05.
