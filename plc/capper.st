(* Holds one bottle, presses and turns a cap on, and checks the torque. *)
FUNCTION_BLOCK FB_Capper
VAR_INPUT
    Enable      : BOOL;
    Reset       : BOOL;
    BottleHere  : BOOL;
    TorqueOK    : BOOL;
END_VAR
VAR_OUTPUT
    HoldGate    : BOOL := TRUE;
    HeadDown    : BOOL;
    FaultNoCaps : BOOL;    (* Three bottles in a row without torque *)
    FaultJam    : BOOL;
    Step        : INT;
    Misses      : INT;
END_VAR
VAR CONSTANT
    WAIT_BOTTLE : INT := 0;
    PRESS       : INT := 10;
    LIFT        : INT := 20;
    RELEASE     : INT := 30;
END_VAR
VAR
    StepTime    : TON;
    LastStep    : INT := -1;
END_VAR

IF Reset THEN
    FaultNoCaps := FALSE;
    FaultJam := FALSE;
    Misses := 0;
END_IF;

(* The timer starts again whenever the step changes or the line stops. *)
StepTime(IN := Enable AND Step = LastStep, PT := T#10s);
LastStep := Step;

IF Enable THEN
    CASE Step OF
        WAIT_BOTTLE:
            IF BottleHere THEN
                Step := PRESS;
            END_IF;

        PRESS:
            IF TorqueOK THEN
                Misses := 0;
                Step := LIFT;
            ELSIF StepTime.ET >= T#1500ms THEN
                Misses := Misses + 1;
                Step := LIFT;
            END_IF;

        LIFT:
            IF StepTime.ET >= T#300ms THEN
                Step := RELEASE;
                IF Misses >= 3 THEN
                    FaultNoCaps := TRUE;
                END_IF;
            END_IF;

        RELEASE:
            IF NOT BottleHere THEN
                Step := WAIT_BOTTLE;
            ELSIF StepTime.ET >= T#2500ms THEN
                FaultJam := TRUE;
            END_IF;
    END_CASE;
END_IF;

HoldGate := Step <> RELEASE;
HeadDown := Enable AND Step = PRESS;
END_FUNCTION_BLOCK
