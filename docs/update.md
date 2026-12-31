# Update from a ZIP file

For computers that cannot clone from GitHub. You download testferry as a ZIP file, and `update.cmd` puts it into the
Git repository of your company, commits, pushes and reloads the Kiro skill.

It needs Node.js and Git. It uses neither PowerShell nor an unzip program, and it never contacts GitHub.

## The first time

1. Create an empty repository on the Git server of your company, for example in Bitbucket.
2. On GitHub, choose **Code**, then **Download ZIP**. Unpack it anywhere.
3. Start `update.cmd` in the unpacked folder and answer two questions:

```text
Complete path of the folder for the company repository: C:\work\scripts\testferry
Address of the company Git repository: https://git.example.com/scm/tools/testferry.git
```

Use the folder in which testferry lies in your workspace. Then one update changes both. An older copy that lies there
already is taken over. The folder is remembered in `.testferry/update.json` in your home folder, and the address in the
settings of Git. Neither gets into a repository.

## Every other time

Download the ZIP file, do not unpack it, and start `update.cmd` in the company folder. It takes the newest
`testferry-*.zip` from `Downloads`. You can also name the file:

```bat
scripts\testferry\update.cmd "D:\files\testferry-main.zip"
```

```text
from    C:\Users\me\Downloads\testferry-main.zip
to      C:\work\scripts\testferry
version 0.8.0 -> 0.9.0 (1a2b3c4)
files   3 new, 14 changed, 1 removed
commit  5d6e7f8 Update testferry to 0.9.0 (1a2b3c4)
reload  C:\work\.kiro\skills\testferry\SKILL.md
reload  start a new Kiro session, so that it reads the new instructions
push    ok
```

## What it protects

| Situation                                                 | What happens                                                                 |
| --------------------------------------------------------- | ---------------------------------------------------------------------------- |
| you changed files and did not commit                      | it stops                                                                     |
| a file of testferry was changed in the company            | it stops and names the file. `--force` replaces it                           |
| the company added own files                               | they stay                                                                    |
| the download is older                                     | it stops. `--force` goes back                                                |
| colleagues pushed something                               | it gets their commits first                                                  |
| the push fails, for example because of a protected branch | the commit stays, and it prints the command for a branch with a pull request |

`testferry-projects/` lies in the workspace, outside the tool. An update never touches it.

| Option               | Purpose                                              |
| -------------------- | ---------------------------------------------------- |
| `--repo <folder>`    | another folder. It is remembered                     |
| `--remote <address>` | another address of the company repository            |
| `--no-push`          | commit only                                          |
| `--force`            | go back to an older version, or replace edited files |

The update also writes the short command `tf` into a workspace that is in use, if it is missing there.

## When the download stops

The ZIP file holds only text: source code, scripts and documents. The folder `test/` is left out. If the download still
stops at the same place each time, a proxy probably holds it back. Ask your IT department to allow `codeload.github.com`.

## For colleagues

They clone the company repository and run `git pull`. When the Kiro skill in their workspace is from another version,
`next` says so. `reload` updates it.
