# fix(player): save everyone once a minute

Characters are saved in one batch every ten minutes, so a crash of the server costs up to ten minutes of position, health and statuses.
This saves them every minute. The batch is one query per interval, whatever the number of players.
