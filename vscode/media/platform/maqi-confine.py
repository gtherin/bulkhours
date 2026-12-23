"""Run a program that can open only the folders given, whatever it starts.

    python3 -I maqi-confine.py --rw DIR --ro DIR ... -- command args

For the assistant of someone who writes in a colleague's chat (owner,
2026-12-23: "they should not be able to see things outside the dashboard and
the folder"). The kernel holds the line (Landlock and seccomp, no privilege
needed), for the program and everything it starts, and nothing can lift it:
  files     DIRs, and the system's own (programs, libraries, /etc, /proc)
  network   TCP to the port of MaQI's models only
  sockets   no unix socket: an editor or a daemon of this account answers there
  sudo      no new privilege
Without the kernel's help it runs nothing.
"""
import ctypes
import os
import pwd
import struct
import sys

CREATE, ADD, RESTRICT, NNP, SECCOMP = 444, 445, 446, 38, 22
READ = 0b1101                       # execute, read a file, list a folder
FILE = 0b1100000000000111           # what applies to a file: + write, truncate, ioctl
SYSTEM = ["/usr", "/bin", "/sbin", "/lib", "/lib64", "/etc", "/opt", "/proc", "/sys", "/run/systemd/resolve"]
DEVICES = ["null", "zero", "full", "random", "urandom", "tty", "ptmx", "pts"]
MODELS_PORT = 4000
libc = ctypes.CDLL(None, use_errno=True)


def call(n, *args):
    r = libc.syscall(ctypes.c_long(n), *args)
    if r < 0:
        raise OSError(ctypes.get_errno(), os.strerror(ctypes.get_errno()))
    return r


def lock(rw, ro):
    abi = call(CREATE, None, ctypes.c_size_t(0), ctypes.c_uint(1))
    if abi < 5 or os.uname().machine != "x86_64":
        raise RuntimeError("this machine cannot confine it (Landlock %d, %s)" % (abi, os.uname().machine))
    every = (1 << 16) - 1
    rules = call(CREATE, struct.pack("QQ", every, 0b11), ctypes.c_size_t(16), ctypes.c_uint(0))

    def allow(path, access):
        try:
            fd = os.open(path, os.O_PATH | os.O_CLOEXEC)
        except FileNotFoundError:
            return
        try:
            call(ADD, ctypes.c_int(rules), ctypes.c_int(1), struct.pack("=Qi", access if os.path.isdir(path) else access & FILE, fd), ctypes.c_uint(0))
        finally:
            os.close(fd)

    for p in SYSTEM + ro:
        allow(p, READ)
    allow("/run/maqi/keys/%s/llm.env" % pwd.getpwuid(os.getuid()).pw_name, READ)
    for d in DEVICES:
        allow("/dev/" + d, every)
    for p in rw:
        allow(p, every)
    call(ADD, ctypes.c_int(rules), ctypes.c_int(2), struct.pack("QQ", 0b10, MODELS_PORT), ctypes.c_uint(0))
    if libc.prctl(NNP, 1, 0, 0, 0):
        raise RuntimeError("no_new_privs refused")
    call(RESTRICT, ctypes.c_int(rules), ctypes.c_uint(0))
    os.close(rules)
    # socket(AF_UNIX) is refused, io_uring (which opens sockets by itself) and
    # the 32-bit calls too.
    LD, EQ, GE, RET = 0x20, 0x15, 0x35, 0x06
    no, yes = 0x00050000 | 1, 0x7FFF0000
    code = [(LD, 0, 0, 4), (EQ, 0, 7, 0xC000003E), (LD, 0, 0, 0), (GE, 5, 0, 0x40000000), (EQ, 4, 0, 425),
            (EQ, 0, 4, 41), (LD, 0, 0, 16), (EQ, 1, 2, 1), (RET, 0, 0, no), (RET, 0, 0, no), (RET, 0, 0, yes)]
    raw = ctypes.create_string_buffer(b"".join(struct.pack("HBBI", *c) for c in code))
    prog = ctypes.create_string_buffer(struct.pack("HxxxxxxP", len(code), ctypes.addressof(raw)))
    if libc.prctl(SECCOMP, 2, prog, 0, 0):
        raise RuntimeError("seccomp refused")


def main(argv):
    at = argv.index("--")
    asked, command = argv[:at], argv[at + 1:]
    dirs = {"--rw": [], "--ro": []}
    for how, path in zip(asked[::2], asked[1::2]):
        dirs[how].append(path)
    lock(dirs["--rw"], dirs["--ro"])
    os.execvp(command[0], command)


if __name__ == "__main__":
    try:
        main(sys.argv[1:])
    except Exception as e:
        sys.exit("maqi-confine: not started, %s" % e)
