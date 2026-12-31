@echo off
rem Puts this version, or the newest testferry-*.zip in Downloads, into the repository of your company.
rem One line on purpose: the update may replace this file while it runs.
node "%~dp0bin\testferry.js" update %* & pause & exit /b
