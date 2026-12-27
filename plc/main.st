(* The line as a whole: start, stop, faults, bottle tracking and counting. Runs every 10 ms. *)
PROGRAM Main
VAR CONSTANT
    STOPPED     : INT := 0;
    STARTING    : INT := 1;
    RUNNING     : INT := 2;
    FAULTED     : INT := 3;
    EMERGENCY   : INT := 4;
    AMPS_LIMIT  : REAL := 9.0;
    TRACK_SIZE  : INT := 16;
END_VAR
VAR
    State       : INT;
    AlarmCode   : INT;      (* The first fault, kept until reset *)
    StartPressed: R_TRIG;
    ResetPressed: R_TRIG;
    HornTime    : TON;
    Overload    : TON;
    BeltStalled : TON;
    FeedPause   : TON;
    Run         : BOOL;

    Filler      : FB_Filler;
    Capper      : FB_Capper;

    (* Results wait in line between the camera and the pusher, in the order the bottles travel *)
    AtCamera    : R_TRIG;
    AtReject    : R_TRIG;
    AtExit      : R_TRIG;
    Results     : ARRAY[0..15] OF BOOL;
    WriteAt     : INT;
    ReadAt      : INT;
    Waiting     : INT;
    PushTime    : TP;
    PushNow     : BOOL;

    GoodCount   : DINT;
    RejectCount : DINT;
    RejectRun   : INT;
END_VAR

StartPressed(CLK := I_Start);
ResetPressed(CLK := I_Reset);

(* ---- Protection. It runs before anything else so that a fault acts in the same scan. ---- *)
Overload(IN := Q_BeltMotor AND I_MotorAmps > AMPS_LIMIT, PT := T#500ms);
BeltStalled(IN := Q_BeltMotor AND I_BeltSpeed < 0.05, PT := T#2s);

IF ResetPressed.Q AND I_EStopOK AND (State = FAULTED OR State = EMERGENCY) THEN
    AlarmCode := 0;
    RejectRun := 0;
    State := STOPPED;
END_IF;

(* The stations clear their own faults later in the scan, so the scan of the reset itself is skipped. *)
IF AlarmCode = 0 AND NOT ResetPressed.Q THEN
    IF NOT I_EStopOK THEN
        AlarmCode := 1;
    ELSIF Overload.Q THEN
        AlarmCode := 2;
    ELSIF BeltStalled.Q THEN
        AlarmCode := 3;
    ELSIF Filler.FaultSlow THEN
        IF I_TankLow THEN
            AlarmCode := 10;
        ELSE
            AlarmCode := 11;
        END_IF;
    ELSIF Filler.FaultEarly THEN
        AlarmCode := 12;
    ELSIF Filler.FaultJam THEN
        AlarmCode := 13;
    ELSIF Capper.FaultNoCaps THEN
        AlarmCode := 20;
    ELSIF Capper.FaultJam THEN
        AlarmCode := 21;
    ELSIF RejectRun >= 5 THEN
        AlarmCode := 30;
    END_IF;
END_IF;

IF NOT I_EStopOK THEN
    State := EMERGENCY;
ELSIF AlarmCode <> 0 AND State <> EMERGENCY THEN
    State := FAULTED;
END_IF;

(* ---- Start and stop. The horn warns people for two seconds before anything moves. ---- *)
HornTime(IN := State = STARTING, PT := T#2s);
IF State = STOPPED AND StartPressed.Q AND NOT I_Stop THEN
    State := STARTING;
ELSIF State = STARTING AND HornTime.Q THEN
    State := RUNNING;
END_IF;
IF I_Stop AND (State = STARTING OR State = RUNNING) THEN
    State := STOPPED;
END_IF;
Run := State = RUNNING;

(* ---- Stations ---- *)
Filler(Enable := Run, Reset := ResetPressed.Q AND NOT Run, BottleHere := I_BottleAtFill, LevelReached := I_LevelReached);
Capper(Enable := Run, Reset := ResetPressed.Q AND NOT Run, BottleHere := I_BottleAtCap, TorqueOK := I_CapTorqueOK);

(* Send another bottle in every two seconds, unless the queue is already long enough. *)
FeedPause(IN := Run AND NOT I_BufferFull AND NOT FeedPause.Q, PT := T#2s);

(* ---- Camera and reject pusher ---- *)
AtCamera(CLK := I_BottleAtCamera);
IF AtCamera.Q AND Waiting < TRACK_SIZE THEN
    Results[WriteAt] := I_CameraLevelOK AND I_CameraCapOK;
    WriteAt := (WriteAt + 1) MOD TRACK_SIZE;
    Waiting := Waiting + 1;
END_IF;

AtReject(CLK := I_BottleAtReject);
PushNow := FALSE;
IF AtReject.Q AND Waiting > 0 THEN
    IF Results[ReadAt] THEN
        RejectRun := 0;
    ELSE
        PushNow := TRUE;
        RejectCount := RejectCount + 1;
        RejectRun := RejectRun + 1;
    END_IF;
    ReadAt := (ReadAt + 1) MOD TRACK_SIZE;
    Waiting := Waiting - 1;
END_IF;
PushTime(IN := PushNow, PT := T#250ms);

AtExit(CLK := I_BottleAtExit);
IF AtExit.Q THEN
    GoodCount := GoodCount + 1;
END_IF;

(* ---- Outputs. Each one is written in exactly one place. ---- *)
Q_BeltMotor := Run;
Q_FeedBottle := Run AND FeedPause.Q;
Q_FillGate := Filler.HoldGate;
Q_FillValve := Filler.OpenValve AND Run;
Q_CapGate := Capper.HoldGate;
Q_CapHeadDown := Capper.HeadDown AND Run;
Q_RejectPusher := PushTime.Q AND I_EStopOK;
Q_Horn := State = STARTING;
Q_LightGreen := Run;
Q_LightAmber := State = STARTING OR I_WearWarning OR I_TankLow;
Q_LightRed := State = FAULTED OR State = EMERGENCY;
END_PROGRAM
