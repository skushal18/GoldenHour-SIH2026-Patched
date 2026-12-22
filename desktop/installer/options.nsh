; The setup program's own page, "Shortcuts and start-up", shown after the
; folder is chosen, and what it does. Included by desk.nsh and admin.nsh, which
; set GH_START_AT_LOGIN to what is ticked by default.
;
; A silent install (/S) takes the same defaults; /NODESKTOP, /NOSTARTMENU and
; /NOSTARTUP or /STARTUP change them. An update keeps what was chosen before.

!include LogicLib.nsh
!include nsDialogs.nsh
!include FileFunc.nsh

!define GH_KEY "Software\GoldenHour\${PRODUCT_NAME}"
!define GH_RUN "Software\Microsoft\Windows\CurrentVersion\Run"

!ifndef BUILD_UNINSTALLER
Var ghDesktop
Var ghStartMenu
Var ghStartup
Var ghBoxDesktop
Var ghBoxStartMenu
Var ghBoxStartup

!macro ghRecall VAR NAME
  ReadRegStr $R1 HKCU "${GH_KEY}" "${NAME}"
  ${If} $R1 == ""
    ReadRegStr $R1 HKLM "${GH_KEY}" "${NAME}"
  ${EndIf}
  ${If} $R1 != ""
    StrCpy ${VAR} $R1
  ${EndIf}
!macroend

!macro ghSwitch SWITCH VAR VALUE
  ClearErrors
  ${GetOptions} $R0 "${SWITCH}" $R1
  ${IfNot} ${Errors}
    StrCpy ${VAR} "${VALUE}"
  ${EndIf}
!macroend

!macro customInit
  StrCpy $ghDesktop "1"
  StrCpy $ghStartMenu "1"
  StrCpy $ghStartup "${GH_START_AT_LOGIN}"
  !insertmacro ghRecall $ghDesktop "Desktop"
  !insertmacro ghRecall $ghStartMenu "StartMenu"
  !insertmacro ghRecall $ghStartup "Startup"
  ${GetParameters} $R0
  !insertmacro ghSwitch "/NODESKTOP" $ghDesktop "0"
  !insertmacro ghSwitch "/NOSTARTMENU" $ghStartMenu "0"
  !insertmacro ghSwitch "/NOSTARTUP" $ghStartup "0"
  !insertmacro ghSwitch "/STARTUP" $ghStartup "1"
!macroend

; The page's functions are written here, not at the top level: this file is read
; before the Modern UI, whose header macro they use.
!macro customPageAfterChangeDir
  Page custom ghOptionsShow ghOptionsLeave

Function ghOptionsShow
  !insertmacro MUI_HEADER_TEXT "Shortcuts and start-up" "Choose how you want to open ${PRODUCT_NAME}."
  nsDialogs::Create 1018
  Pop $0
  ${If} $0 == error
    Abort
  ${EndIf}
  ${NSD_CreateCheckbox} 0 8u 100% 14u "Put a shortcut on the &desktop"
  Pop $ghBoxDesktop
  ${NSD_CreateCheckbox} 0 28u 100% 14u "Add it to the Start &menu"
  Pop $ghBoxStartMenu
  ${NSD_CreateCheckbox} 0 48u 100% 14u "Start it when &Windows starts"
  Pop $ghBoxStartup
  ${NSD_CreateLabel} 0 72u 100% 30u "${GH_STARTUP_HINT}"
  Pop $0
  ${NSD_SetState} $ghBoxDesktop $ghDesktop
  ${NSD_SetState} $ghBoxStartMenu $ghStartMenu
  ${NSD_SetState} $ghBoxStartup $ghStartup
  nsDialogs::Show
FunctionEnd

Function ghOptionsLeave
  ${NSD_GetState} $ghBoxDesktop $ghDesktop
  ${NSD_GetState} $ghBoxStartMenu $ghStartMenu
  ${NSD_GetState} $ghBoxStartup $ghStartup
FunctionEnd
!macroend

!macro ghShortcut WANTED LINK
  ${If} ${WANTED} == "1"
    CreateShortCut "${LINK}" "$appExe" "" "$appExe" 0 "" "" "${APP_DESCRIPTION}"
    ClearErrors
    WinShell::SetLnkAUMI "${LINK}" "${APP_ID}"
  ${Else}
    Delete "${LINK}"
  ${EndIf}
!macroend

!macro customInstall
  !insertmacro ghShortcut $ghDesktop "$DESKTOP\${PRODUCT_NAME}.lnk"
  !insertmacro ghShortcut $ghStartMenu "$SMPROGRAMS\${PRODUCT_NAME}.lnk"
  ${If} $ghStartup == "1"
    WriteRegStr SHCTX "${GH_RUN}" "${PRODUCT_NAME}" '"$appExe" --hidden'
  ${Else}
    DeleteRegValue SHCTX "${GH_RUN}" "${PRODUCT_NAME}"
  ${EndIf}
  WriteRegStr SHCTX "${GH_KEY}" "Desktop" $ghDesktop
  WriteRegStr SHCTX "${GH_KEY}" "StartMenu" $ghStartMenu
  WriteRegStr SHCTX "${GH_KEY}" "Startup" $ghStartup
!macroend
!endif

; Removing the program removes everything it put on the PC, including this
; Windows user's saved sign-in. An update (which runs the old uninstaller
; first) keeps it.
!macro customUnInstall
  ${IfNot} ${isUpdated}
    Delete "$DESKTOP\${PRODUCT_NAME}.lnk"
    Delete "$SMPROGRAMS\${PRODUCT_NAME}.lnk"
    DeleteRegValue SHCTX "${GH_RUN}" "${PRODUCT_NAME}"
    DeleteRegValue HKCU "${GH_RUN}" "${PRODUCT_NAME}"
    DeleteRegKey SHCTX "${GH_KEY}"
    DeleteRegKey HKCU "${GH_KEY}"
    SetShellVarContext current
    RMDir /r "$APPDATA\${PRODUCT_NAME}"
    ${If} $installMode == "all"
      SetShellVarContext all
    ${EndIf}
  ${EndIf}
!macroend
