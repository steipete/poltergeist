# Profile the terminal panel

Run `POLTERGEIST_PANEL_PROFILE=1 poltergeist panel` in a terminal to log status refreshes, Git work and script timings. Status scripts run asynchronously after the first snapshot. Their output can appear after the target list.

For expensive checks, increase `cooldownSeconds` on status scripts or `refreshSeconds` on summary scripts. Reduce `maxLines` to limit the amount of output rendered. See the [panel configuration](panel.md#configuration-poltergeistconfigjson) for the defaults.
