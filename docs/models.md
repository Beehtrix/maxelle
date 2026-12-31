# Models

[Back to the README](../README.md)

| Provider                | Setup                                                                                                                                                                                                                                                          |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Plan quota**          | Included in Premium and Ultimate. Nothing to set up: sign in to your Maxelle account. Automatic uses a fast model and moves hard work to a stronger one. When the month's quota runs out, credits you bought are used.                                         |
| **ChatGPT** (Codex SDK) | Sign in on OpenAI's page. Uses your ChatGPT plan.                                                                                                                                                                                                              |
| **Claude** (Agent SDK)  | If Claude Code is installed and signed in on this computer, one click uses it, with your Claude plan or your API account. A plan answers only at the computer, not for your phone or in the cloud. Or sign in on the Claude Console page, billed as API usage. |
| **OpenAI API**          | Save your key in Settings. It goes to the system credential store.                                                                                                                                                                                             |
| **Google Gemini**       | Save your key from Google AI Studio in Settings. It goes to the system credential store. A Google AI Pro or Ultra plan cannot be used.                                                                                                                         |
| **Ollama**              | Start Ollama and download a model, for example `ollama pull llama3.2`. Only models stored on your computer are accepted.                                                                                                                                       |

You can add any other provider too, see below.

Pick a model from the provider's own list, or type its name. Maxelle never sees your password: sign-in runs in the vendor's command line tool, in a profile separate from any other login on your computer.

What a provider receives is described in [Your data and your say](privacy.md#what-a-cloud-model-receives).

## Add another provider

Any service with an OpenAI-compatible API works, for example OpenRouter, Groq, Mistral or DeepSeek. So does a server on this computer, such as LM Studio, llama.cpp or vLLM.

Ask in a conversation: "add Groq", or "connect my model from LM Studio". Maxelle prepares a card with the address. You check it, enter the key in the card and press Add provider. You can do the same in Settings, Model, Another provider.

- The app tests the connection before it saves anything, and reads the list of models. A few services, such as OpenRouter, show that list to anyone, so a wrong key there shows only at the first reply.
- The key is stored encrypted on this computer and belongs to that address. If the address changes, nothing is sent until you connect the provider again.
- Addresses on the internet need `https`. Plain `http` works only for this computer.
- These providers answer on the computer where you added them. The phone and the cloud do not use them.
- The phone answers with the plan quota or passes the question to your computer. It does not use API keys.

The list is a file you can read and edit, `providers.json` in the app's data folder (on macOS `~/Library/Application Support/ai.maxelle.maxelle`). It holds no keys:

```json
{
  "providers": [{ "name": "LM Studio", "url": "http://localhost:1234/v1", "models": [] }]
}
```

Name models in `models` when a server does not list them itself. A provider you write there by hand appears in Settings, where you connect it.

## Download a local model

Ask for one: "download a small model for coding". Maxelle picks one from the Ollama library that should fit the memory of your computer. The card shows how large it is and downloads it after you agree. [Ollama](https://ollama.com) has to be running.

## Bring your own assistant

If you run [Hermes Agent](https://hermes-agent.nousresearch.com) or [OpenClaw](https://openclaw.ai) on the same computer, connect it under Settings, Other assistants, and mention it like an agent. It gets only what you write in that conversation. Maxelle shows its replies and never acts on them, and your own agents do not read them.

[Antigravity](https://antigravity.google) needs no address or key: when `agy` is installed and signed in, press Connect. It runs with `--sandbox`, gets none of Maxelle's tools, and every permission it asks for is refused.
