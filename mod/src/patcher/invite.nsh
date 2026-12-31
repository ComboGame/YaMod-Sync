!macro customInstall
  WriteRegStr SHCTX "Software\Classes\ymx-room" "" "URL:YandexMusicX Room"
  WriteRegStr SHCTX "Software\Classes\ymx-room" "URL Protocol" ""
  WriteRegStr SHCTX "Software\Classes\ymx-room\shell\open\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" -- "%1"'
!macroend

!macro customUnInstall
  ReadRegStr $0 SHCTX "Software\Classes\ymx-room\shell\open\command" ""
  ${If} $0 == '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" -- "%1"'
    DeleteRegKey SHCTX "Software\Classes\ymx-room"
  ${EndIf}
!macroend
