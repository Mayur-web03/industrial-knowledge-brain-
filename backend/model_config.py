"""Use the same Groq chat model for generation, verification and indexing."""
import os


def groq_model():
    return os.getenv("GROQ_MODEL", "").strip() or "openai/gpt-oss-120b"
