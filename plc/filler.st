(* Holds one bottle, fills it until the level sensor sees liquid, then lets it go. *)
FUNCTION_BLOCK FB_Filler
VAR_INPUT
    Enable      : BOOL;
    Reset       : BOOL;
    BottleHere  : BOOL;
    LevelReached: BOOL;
END_VAR
VAR_OUTPUT
    HoldGate    : BOOL := TRUE;
    OpenValve   : BOOL;
    FaultSlow   : BOOL;    (* Level never reached: sensor dead or tank empty *)
    FaultEarly  : BOOL;    (* Level seen too soon: sensor stuck on *)
    FaultJam    : BOOL;    (* The bottle did not leave *)
    Step        : INT;
END_VAR
VAR CONSTANT
    WAIT_BOTTLE : INT := 0;
    SETTLE      : INT := 10;
    FILL        : INT := 20;
    DRIP        : INT := 30;
    RELEASE     : INT := 40;
END_VAR
VAR
    StepTime    : TON;
    LastStep    : INT := -1;
    Interrupted : BOOL;    (* The line stopped halfway through this fill *)
END_VAR

IF Reset THEN
    FaultSlow := FALSE;
    FaultEarly := FALSE;
    FaultJam := FALSE;
    (* A bottle that was being filled is sent on. The camera decides if it is good. *)
    IF Step = SETTLE OR Step = FILL OR Step = DRIP THEN
        Step := RELEASE;
    END_IF;
END_IF;

(* The timer starts again whenever the step changes or the line stops. *)
StepTime(IN := Enable AND Step = LastStep, PT := T#10s);
LastStep := Step;
IF Step = FILL AND NOT Enable THEN
    Interrupted := TRUE;
END_IF;

IF Enable THEN
    CASE Step OF
        WAIT_BOTTLE:
            IF BottleHere THEN
                Step := SETTLE;
            END_IF;

        SETTLE:
            IF StepTime.ET >= T#250ms THEN
                Step := FILL;
                Interrupted := FALSE;
            END_IF;

        FILL:
            IF LevelReached AND StepTime.ET < T#800ms AND NOT Interrupted THEN
                FaultEarly := TRUE;
            ELSIF LevelReached THEN
                Step := DRIP;
            ELSIF StepTime.ET >= T#3s THEN
                FaultSlow := TRUE;
            END_IF;

        DRIP:
            IF StepTime.ET >= T#200ms THEN
                Step := RELEASE;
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
OpenValve := Enable AND Step = FILL AND NOT (FaultSlow OR FaultEarly);
END_FUNCTION_BLOCK
