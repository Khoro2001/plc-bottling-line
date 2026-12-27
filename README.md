# Virtual Bottling Line with PLC Control

A bottling line that runs in the browser, controlled by real PLC code. Bottles are fed, filled, capped, inspected and sorted in 3D while the program behind it runs every 10 milliseconds. Break something and the PLC finds the fault, stops the line safely and says what to fix. Wear out the motor and the system says how long it has left.

**[Open the live demo](https://khoro2001.github.io/plc-bottling-line/)**

Built by **Murendeni Mulaudzi** ([Khoro2001](https://github.com/Khoro2001)).

## Purpose

When a factory line stops without warning, everything behind it stops too. Two kinds of software prevent that, and this project joins them:

1. **Control.** A PLC (programmable logic controller) is the small, tough computer that runs a machine. It has to react to every fault within milliseconds and never do anything unsafe.
2. **Predictive maintenance.** Sensors on a motor can show damage long before it breaks, so the repair is planned instead of forced.

## What you can do

- Start, stop and reset the line, and press the emergency stop.
- Look closely at the filler, capper, inspection camera and motor.
- Cause six faults: a jammed bottle, a dead level sensor, a sensor stuck on, no caps, an empty tank and a worn motor bearing.
- Watch the motor's vibration, the frequency of the damage and the forecast.
- Read the PLC program while it runs, with the live value of each variable beside its line.
- Run time up to 20 times faster.

## How it fits together

```mermaid
flowchart LR
    M[Virtual machine<br>belt, bottles, sensors, motor] -->|sensor signals| P[PLC program<br>Structured Text, every 10 ms]
    P -->|motors, valves, gates| M
    M -->|vibration recording| F[Failure forecast]
    F -->|wear warning| P
    M --> S[3D view and operator screen]
    P --> S
    F --> S
```

The PLC program and the machine only meet through the 29 signals listed in `plc/io.st`, just as real ones only meet through wires. The program cannot look inside the simulation.

## The PLC side

The control program is written in Structured Text, one of the languages of the PLC standard IEC 61131-3. This project includes its own compiler and runtime for a subset of that language: strict types, 16-bit and 32-bit number limits, function blocks with their own memory, and the standard timers and edge triggers. A program with a mistake is refused before it starts. A division by zero stops the PLC and switches off every output.

Decisions worth reading in the code:

- **The emergency stop is wired normally closed**, so a cut wire stops the line too. Releasing it never restarts anything.
- **The first fault is kept.** One failure often causes others, and the operator needs the original.
- **Faults are told apart by reasoning, not by extra sensors.** A fill that takes too long is an empty tank if the tank is low, and a broken sensor if it is not.
- **Inspection results travel with the bottles.** They wait in a queue between the camera and the pusher, so the right bottle is rejected even after a stop.
- **A horn sounds for two seconds** before the belt moves.

## The forecast

A damaged bearing makes a rhythm that depends only on its shape and speed. For this motor, a 6205 bearing at 1480 rpm, that is 88.4 times a second. The system records one second of vibration every hour, splits it into frequencies and watches that rhythm. It learns what is normal, warns when the rhythm stays well above it, and fits a growth curve to estimate the time left.

Tested on 500 simulated motors that were not used while tuning it, and on 500 healthy ones:

| Result | Value |
| --- | --- |
| Failures missed | 0 of 500 |
| False alarms in 250,000 healthy hours | 0 |
| Typical warning before the danger level | 121 hours |
| Typical warning from a simple vibration limit | 17 hours |
| Typical error two days before | 8 hours |
| Early forecasts whose range held the true time | 87% |

These motors are simulated, and their damage grows in the same way the forecast assumes. Real motors are messier, so real results would be worse. `npm run backtest` repeats the test.

## Tech stack

| Part | Technology |
| --- | --- |
| Control program | IEC 61131-3 Structured Text |
| PLC compiler and runtime, simulation, forecast | TypeScript, no libraries |
| 3D view | Three.js |
| Operator screen | HTML, CSS, TypeScript |
| Build | esbuild, into one HTML file |
| Tests | Node.js test runner, 21 tests |
| Automation | GitHub Actions |

## Project structure

```text
plc-bottling-line/
├── .github/workflows/
│   ├── pages.yml          Publishes the live demo
│   └── tests.yml          Type check, tests and build on every push
├── plc/                   The control program
│   ├── io.st              Every signal between PLC and machine
│   ├── main.st            Start, stop, faults, tracking, counting
│   ├── filler.st          Filling station
│   └── capper.st          Capping station
├── src/
│   ├── line.ts            Joins machine, PLC and forecast
│   ├── plc/               Compiler and runtime for Structured Text
│   │   ├── lexer.ts       Text into words
│   │   ├── parser.ts      Words into statements
│   │   ├── runtime.ts     Type checks and the scan cycle
│   │   └── blocks.ts      Standard timers, edges and counter
│   ├── plant/
│   │   ├── plant.ts       Belt, bottles, stations and faults
│   │   └── bearing.ts     Motor wear and vibration
│   ├── maintenance/
│   │   ├── spectrum.ts    Splits vibration into frequencies
│   │   └── forecast.ts    Warning and time left
│   └── ui/                3D scene, charts, code viewer and screen
├── tests/
│   ├── plc.test.ts        The language and its timers
│   └── line.test.ts       Every fault, safety and the forecast
├── tools/
│   ├── build.ts           Builds the page
│   └── backtest.ts        Scores the forecast
├── package.json
└── tsconfig.json
```

This is a simulation for learning. It is not certified for controlling real machines.
