"""The Engine host for RockAnalytica's apps (see README.md).

Importing this package loads no native code, so ``bootstrap.main`` can move
the protocol off stdin and stdout before anything does.
"""

__version__ = "0.12.0"
PROTOCOL_VERSION = 1
