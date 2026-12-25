# Support module

Use a tool-first design. Every tool requires actor context and checks order ownership. The LLM may summarize tool results and classify a delay from timeline evidence, but must never create a status, GPS coordinate, ETA or event that the database did not return. Return an explicit unavailable/unknown response when facts are missing.
