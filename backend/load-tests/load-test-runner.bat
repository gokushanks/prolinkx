@echo off
REM Load Test Runner Script for Windows
REM Orchestrates both k6 and Artillery load tests with result collection

setlocal enabledelayedexpansion

REM Configuration
set BASE_URL=%BASE_URL:http://localhost:5000%
set TEST_DURATION=%TEST_DURATION:10m%
set K6_VUS=%K6_VUS:1000%
set RESULTS_DIR=load-test-results
for /f "tokens=2-4 delims=/ " %%a in ('date /t') do (set mydate=%%c%%a%%b)
for /f "tokens=1-2 delims=/:" %%a in ('time /t') do (set mytime=%%a%%b)
set TIMESTAMP=%mydate%_%mytime%

echo.
echo =====================================
echo   ProlinkX Load Testing Suite
echo ======================================
echo.

REM Check if backend is running
echo Checking backend health at %BASE_URL%...
curl -s "%BASE_URL%/health" >nul 2>&1
if errorlevel 1 (
    echo [ERROR] Backend not responding at %BASE_URL%
    echo [INFO]  Make sure backend is running: npm start
    exit /b 1
)
echo [OK] Backend is healthy
echo.

REM Create results directory
if not exist "%RESULTS_DIR%" mkdir "%RESULTS_DIR%"

REM Parse command line arguments
set TEST_TYPE=%1
if "%TEST_TYPE%"=="" set TEST_TYPE=both

if "%TEST_TYPE%"=="k6" goto run_k6
if "%TEST_TYPE%"=="artillery" goto run_artillery
if "%TEST_TYPE%"=="both" goto run_k6
echo [ERROR] Invalid test type: %TEST_TYPE%
echo Usage: load-test-runner.bat [k6^|artillery^|both]
exit /b 1

:run_k6
echo.
echo =======================================
echo   Running k6 Load Test
echo =======================================
echo.

set K6_RESULTS=%RESULTS_DIR%\k6-results-%TIMESTAMP%.json

where k6 >nul 2>&1
if errorlevel 1 (
    echo [ERROR] k6 is not installed
    echo [INFO]  Install: npm install -g k6
    if "%TEST_TYPE%"=="k6" exit /b 1
    goto run_artillery
)

echo Running k6 test...
echo   Simulating: %K6_VUS% concurrent users
echo   Duration: %TEST_DURATION%
echo   Target: %BASE_URL%
echo.

set BASE_URL=%BASE_URL%
k6 run ^
  --vus %K6_VUS% ^
  --duration %TEST_DURATION% ^
  --summary-export="%K6_RESULTS%" ^
  backend/load-tests/k6-test.js
if errorlevel 1 (
    echo [ERROR] k6 test failed
    if "%TEST_TYPE%"=="k6" exit /b 1
    goto run_artillery
)

echo.
echo [OK] k6 test completed
echo     Results saved: %K6_RESULTS%
echo.

:run_artillery
if "%TEST_TYPE%"=="k6" goto summary

echo.
echo =======================================
echo   Running Artillery Load Test
echo =======================================
echo.

set ARTILLERY_RESULTS=%RESULTS_DIR%\artillery-results-%TIMESTAMP%.json

call npm list artillery >nul 2>&1
if errorlevel 1 (
    echo [ERROR] Artillery is not installed
    echo [INFO]  Install: npm install --save-dev artillery
    goto summary
)

echo Running Artillery test...
echo   Simulating: ~1000 concurrent users
echo   Target: %BASE_URL%
echo.

set BASE_URL=%BASE_URL%
call npx artillery run ^
  --output "%ARTILLERY_RESULTS%" ^
  backend/load-tests/artillery-config.yml
if errorlevel 1 (
    echo [ERROR] Artillery test failed
    goto summary
)

echo.
echo [OK] Artillery test completed
echo     Results saved: %ARTILLERY_RESULTS%
echo.

:summary
echo.
echo =======================================
echo   Test Summary
echo =======================================
echo.
echo [OK] All load tests completed!
echo     Results directory: %RESULTS_DIR%\
echo.
echo Next steps:
echo   1. Review k6-results JSON for detailed metrics
echo   2. Review artillery-results JSON for endpoint breakdowns
echo   3. Check response times in context of SLA targets
echo   4. Monitor error rates and rate limiting triggers
echo.

endlocal
