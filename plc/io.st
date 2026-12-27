(* Every wire between the PLC and the machine. The program never sees anything else. *)
VAR_GLOBAL
    (* Inputs: push buttons and safety *)
    I_Start          AT %IX0.0 : BOOL;
    I_Stop           AT %IX0.1 : BOOL;
    I_Reset          AT %IX0.2 : BOOL;
    I_EStopOK        AT %IX0.3 : BOOL;   (* Wired normally closed: a cut wire also stops the line *)
    (* Inputs: photo-eyes along the belt *)
    I_BufferFull     AT %IX1.0 : BOOL;
    I_BottleAtFill   AT %IX1.1 : BOOL;
    I_BottleAtCap    AT %IX1.2 : BOOL;
    I_BottleAtCamera AT %IX1.3 : BOOL;
    I_BottleAtReject AT %IX1.4 : BOOL;
    I_BottleAtExit   AT %IX1.5 : BOOL;
    (* Inputs: process *)
    I_LevelReached   AT %IX2.0 : BOOL;
    I_CapTorqueOK    AT %IX2.1 : BOOL;
    I_CameraLevelOK  AT %IX2.2 : BOOL;
    I_CameraCapOK    AT %IX2.3 : BOOL;
    I_TankLow        AT %IX2.4 : BOOL;
    I_WearWarning    AT %IX2.5 : BOOL;   (* From the maintenance forecast *)
    I_MotorAmps      AT %ID10  : REAL;
    I_BeltSpeed      AT %ID11  : REAL;   (* Metres per second, from the encoder *)

    (* Outputs *)
    Q_BeltMotor      AT %QX0.0 : BOOL;
    Q_FeedBottle     AT %QX0.1 : BOOL;
    Q_FillGate       AT %QX0.2 : BOOL;   (* TRUE = gate holds the bottle *)
    Q_FillValve      AT %QX0.3 : BOOL;
    Q_CapGate        AT %QX0.4 : BOOL;
    Q_CapHeadDown    AT %QX0.5 : BOOL;
    Q_RejectPusher   AT %QX0.6 : BOOL;
    Q_Horn           AT %QX1.0 : BOOL;
    Q_LightGreen     AT %QX1.1 : BOOL;
    Q_LightAmber     AT %QX1.2 : BOOL;
    Q_LightRed       AT %QX1.3 : BOOL;
END_VAR
