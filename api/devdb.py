"""Dev Postgres 16 + pgvector on 127.0.0.1:5433, using the binaries bundled in the pgserver wheel.
Runs as its own process so it outlives API restarts and crashes.

    python -m api.devdb start | stop | status
"""
import subprocess
import sys
from pathlib import Path

import pgserver

ROOT = Path(__file__).resolve().parent.parent
DATA, LOG = ROOT / ".pgdata", ROOT / ".pgdata.log"  # log outside the data dir: Postgres locks files inside it
BIN = Path(pgserver.__file__).parent / "pginstall" / "bin"
PORT = 5433


def pg(tool, *args, check=True):
    return subprocess.run([str(BIN / f"{tool}.exe" if sys.platform == "win32" else BIN / tool), *args], check=check)


def main(cmd):
    if cmd == "start":
        if not (DATA / "PG_VERSION").exists():
            pg("initdb", "-D", str(DATA), "-U", "postgres", "--auth=trust", "-E", "UTF8")
        if pg("pg_ctl", "-D", str(DATA), "status", check=False).returncode != 0:
            pg("pg_ctl", "-D", str(DATA), "-l", str(LOG), "-o", f"-p {PORT} -h 127.0.0.1", "-w", "-t", "60", "start")
        print(f"DATABASE_URL=postgresql://postgres@127.0.0.1:{PORT}/postgres")
    elif cmd == "stop":
        pg("pg_ctl", "-D", str(DATA), "-m", "fast", "stop")
    else:
        sys.exit(pg("pg_ctl", "-D", str(DATA), "status", check=False).returncode)


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "status")
