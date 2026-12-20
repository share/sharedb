export = {
  major: 1,
  minor: 2,
  checkAtLeast: checkAtLeast
};

function checkAtLeast(toCheck: Protocol, checkAgainst: Protocol): boolean {
  toCheck = normalizedProtocol(toCheck);
  checkAgainst = normalizedProtocol(checkAgainst);
  if (toCheck.major! > checkAgainst.major!) return true;
  return toCheck.major === checkAgainst.major &&
    toCheck.minor! >= checkAgainst.minor!;
}

function normalizedProtocol(protocol: Protocol): {major: number; minor: number} {
  if (typeof protocol === 'string') {
    var segments = protocol.split('.');
    protocol = {
      major: segments[0],
      minor: segments[1]
    };
  }

  return {
    major: +(protocol.protocol || protocol.major || 0),
    minor: +(protocol.protocolMinor || protocol.minor || 0)
  };
}

type Protocol = string | {
  major?: number | string;
  minor?: number | string;
  protocol?: number;
  protocolMinor?: number;
};
