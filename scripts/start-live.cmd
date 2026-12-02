@echo off
rem Starts the live OIMS app on 127.0.0.1:4300 (only Caddy talks to it).
rem Settings such as the database password are read from the .env file in the project folder.
cd /d D:\Book_Booking_System
set NODE_ENV=production
set PORT=4300
if not exist logs mkdir logs
"C:\Program Files\nodejs\node.exe" server\src\index.js >> logs\app.log 2>&1
