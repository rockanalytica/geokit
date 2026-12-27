# geokit-engine

An **Engine** is one long-running Python process that an app's desktop core
starts and talks to over its stdin and stdout. It opens no port. This
package is the generic part: the protocol, the request loop, Array files,
the start-up and a stand-in for tests. An app adds its methods.

## An app's Engine

```python
# my_engine/__main__.py
from geokit_engine.bootstrap import main


def factory(write, scratch, root):
    from geokit_engine import arrays
    from geokit_engine.server import Engine, method, require

    @method("points.centre")
    def centre(engine, params):
        xyz = arrays.read(engine.scratch, require(params, "points", dict), ndim=2)
        return {"centre": xyz.mean(axis=0)}

    return Engine(write, scratch=scratch, root=root)


main(factory)
```

Import everything that loads native code inside `factory`: by then `main`
has moved the protocol off stdin and stdout.

The core starts it as `python -m my_engine --scratch DIR [--root DIR]`, with
the host in `geokit_env::engine`.

- `--scratch` is where Array files cross. Make one for each Engine and each
  launch, and delete it when the Engine has ended.
- `--root` is the one folder a method may read, through
  `engine.stored(relative)`. It must be apart from the scratch folder. The
  Engine writes nothing there; a method must open what it gets for reading
  only, and check what it reads from it.

## Protocol

JSON-RPC 2.0, one UTF-8 object per line, both ways, no batches. stdout
carries the protocol and nothing else: logs, tracebacks and what a library
prints go to stderr. Numbers that are not finite are not JSON and are never
written.

| Method            | Params | Result                                  |
| ----------------- | ------ | --------------------------------------- |
| `engine.hello`    |        | `{protocol, version, methods, maxLine}` |
| `engine.cancel`   | `{id}` | `{cancelled}`                           |
| `engine.shutdown` |        | `{}`, then the process ends with code 0 |

| Note               | Params                            |
| ------------------ | --------------------------------- |
| `engine.ready`     | as `engine.hello`; the first line |
| `request.progress` | `{id, fraction, message}`         |
| `engine.log`       | `{level, message}`                |

| `error.code` | When                                                                        |
| ------------ | --------------------------------------------------------------------------- |
| -32700       | The line is not JSON.                                                       |
| -32600       | Not a JSON-RPC 2.0 request, or a line over `maxLine`.                       |
| -32601       | No such method.                                                             |
| -32602       | The params don't fit: `data.code` is `request.invalid_params`.              |
| -32603       | A bug in the Engine, or an answer that is not JSON. Details are in the log. |
| -32000       | A Problem, to tell the user.                                                |

A Problem's `data` is `{code, english, params}`, and each of the `params`
is text or a whole number, as `geokit-env` reads them. Any exception with
those three attributes is a Problem, `geokit_geo`'s included.
`request.cancelled` and `request.no_root` can come from the host itself.

A request over `maxLine` bytes is answered with `id: null`, since it was
never read: the core must not send one.

A method that takes long returns a `Deferred`; only that can be cancelled,
and only where its work calls `progress`. A plain method holds up every
other request, `engine.cancel` and the closing of stdin included.

## Array files

Raw little-endian, C-ordered bytes with no header, in the scratch folder,
described by `{path, dtype, shape}` with `path` relative to that folder.
`dtype` is `uint8`, `int8`, `uint16`, `int16`, `uint32`, `int32`, `float32`
or `float64`, and `shape` has at most 32 dimensions. `arrays.read` deletes
the file once read, and refuses one over 1 GiB unless told otherwise. A path
that names a Windows device (`NUL`, `COM1`) is refused on every platform.

## Testing

`geokit_engine.harness` holds `Pipe`, which runs an Engine as a process, and
`InProcess`, which runs one on a thread. `python -m geokit_engine.standin`
is an Engine of no app, for tests of whatever starts Engines; it needs numpy
only for `standin.double`.
